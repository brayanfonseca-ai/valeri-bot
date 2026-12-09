"""
Despliega (o actualiza) el stack del agente de novedades viales de Valeri. Idempotente.

Solo crea o modifica recursos PROPIOS de este stack (prefijos `vial-novedades` y `agente_novedades_viales`):
  - Bucket S3   vial-novedades-datos-<cuenta>        (catálogos: corredores estándar y municipios)
  - Rol IAM     vial-novedades-herramientas-role      (Lambda; lee datos de INVÍAS/Waze y el bucket vial)
  - Lambda      vial-novedades-herramientas            (herramientas MCP)
  - Rol IAM     vial-novedades-gateway-role            (Gateway; invoca solo la Lambda anterior)
  - Gateway     vial-novedades-gateway (MCP, IAM) + target vial-novedades-herramientas
  - Rol IAM     vial-novedades-harness-role            (agente; modelo + gateway propio + logs)
  - Harness     agente_novedades_viales + endpoint `produccion`
No toca ningún otro agente, gateway, Lambda, tabla ni bucket. Lee (sin modificar) los datos de las ingestas
existentes de INVÍAS y Waze en s3://integraciones-ia.

Uso:  python desplegar.py [--promover]      (--promover mueve el endpoint `produccion` a la última versión)
Requiere boto3 reciente (con bedrock-agentcore-control: create_harness) y credenciales en el entorno.
"""
import argparse
import io
import json
import os
import time
import zipfile

import boto3
from botocore.exceptions import ClientError

REGION = "us-east-2"
BASE = os.path.dirname(os.path.abspath(__file__))
TAGS = {"proyecto": "valeri", "modulo": "novedades-viales"}
# Nova Micro se probó primero: con herramientas en el harness devolvía "Model produced invalid sequence as part of
# ToolUse". Claude Sonnet 4.6 es el que ya usa (y funciona) el agente de RR. HH. en esta cuenta.
# 2026-12-01: por decisión del negocio se vuelve a Nova Micro (más barato). La Lambda ya arma el mensaje completo
# (mensaje_whatsapp) y el agente solo lo copia, así que la exigencia sobre el modelo es menor que en la primera prueba.
# Si vuelve a fallar con herramientas: VIAL_MODELO=global.anthropic.claude-sonnet-4-6 python desplegar.py --promover
# Resultado 2026-12-01 (versión 9): Nova Micro volvió a fallar con "Model produced invalid sequence as part of ToolUse"
# en todas las consultas. Se deja Sonnet 4.6 hasta probar otro modelo en el endpoint DEFAULT sin promover.
MODELO = os.environ.get("VIAL_MODELO", "global.anthropic.claude-sonnet-4-6")

sts = boto3.client("sts", region_name=REGION)
CUENTA = sts.get_caller_identity()["Account"]
BUCKET = f"vial-novedades-datos-{CUENTA}"
LAMBDA = "vial-novedades-herramientas"
GATEWAY = "vial-novedades-gateway"
TARGET = "vial-novedades-herramientas"
HARNESS = "agente_novedades_viales"
ROL_LAMBDA, ROL_GATEWAY, ROL_HARNESS = "vial-novedades-herramientas-role", "vial-novedades-gateway-role", "vial-novedades-harness-role"

s3 = boto3.client("s3", region_name=REGION)
iam = boto3.client("iam", region_name=REGION)
lam = boto3.client("lambda", region_name=REGION)
ac = boto3.client("bedrock-agentcore-control", region_name=REGION)


def log(*a):
    print("[desplegar]", *a, flush=True)


def esperar(fn, listo, intentos=60, pausa=5, que=""):
    for _ in range(intentos):
        estado = fn()
        if estado in listo:
            return estado
        if estado and "FAIL" in str(estado):
            raise RuntimeError(f"{que} quedó en {estado}")
        time.sleep(pausa)
    raise TimeoutError(f"{que} no quedó listo")


def solo_parametros(operacion, kwargs):
    """Filtra a los parámetros que acepta la operación y envuelve en {"optionalValue": ...} los que lo piden
    (las operaciones Update* de AgentCore usan ese envoltorio para campos que se pueden borrar)."""
    miembros = ac.meta.service_model.operation_model(operacion).input_shape.members
    salida = {}
    for k, v in kwargs.items():
        if k not in miembros or v is None:
            continue
        sh = miembros[k]
        if sh.type_name == "structure" and list(sh.members) == ["optionalValue"] and not (isinstance(v, dict) and "optionalValue" in v):
            v = {"optionalValue": v}
        salida[k] = v
    return salida


# ── S3 ───────────────────────────────────────────────────────────────────────
def bucket():
    try:
        s3.head_bucket(Bucket=BUCKET)
        log("bucket existe", BUCKET)
    except ClientError:
        s3.create_bucket(Bucket=BUCKET, CreateBucketConfiguration={"LocationConstraint": REGION})
        log("bucket creado", BUCKET)
    s3.put_public_access_block(Bucket=BUCKET, PublicAccessBlockConfiguration={
        "BlockPublicAcls": True, "IgnorePublicAcls": True, "BlockPublicPolicy": True, "RestrictPublicBuckets": True})
    s3.put_bucket_encryption(Bucket=BUCKET, ServerSideEncryptionConfiguration={
        "Rules": [{"ApplyServerSideEncryptionByDefault": {"SSEAlgorithm": "AES256"}}]})
    s3.put_bucket_tagging(Bucket=BUCKET, Tagging={"TagSet": [{"Key": k, "Value": v} for k, v in TAGS.items()]})


# ── IAM ──────────────────────────────────────────────────────────────────────
def rol(nombre, confianza, politicas):
    try:
        arn = iam.get_role(RoleName=nombre)["Role"]["Arn"]
        iam.update_assume_role_policy(RoleName=nombre, PolicyDocument=json.dumps(confianza))
        log("rol existe", nombre)
    except ClientError:
        arn = iam.create_role(RoleName=nombre, AssumeRolePolicyDocument=json.dumps(confianza),
                              Tags=[{"Key": k, "Value": v} for k, v in TAGS.items()])["Role"]["Arn"]
        log("rol creado", nombre)
    for pn, doc in politicas.items():
        iam.put_role_policy(RoleName=nombre, PolicyName=pn, PolicyDocument=json.dumps(doc))
    return arn


def confianza_servicio(servicio, condicion=None):
    st = {"Effect": "Allow", "Principal": {"Service": servicio}, "Action": "sts:AssumeRole"}
    if condicion:
        st["Condition"] = condicion
    return {"Version": "2012-10-17", "Statement": [st]}


def rol_lambda():
    return rol(ROL_LAMBDA, confianza_servicio("lambda.amazonaws.com"), {"vial-novedades-herramientas": {
        "Version": "2012-10-17", "Statement": [
            {"Sid": "Logs", "Effect": "Allow", "Action": ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"],
             "Resource": f"arn:aws:logs:{REGION}:{CUENTA}:log-group:/aws/lambda/{LAMBDA}*"},
            {"Sid": "LeerCatalogos", "Effect": "Allow", "Action": "s3:GetObject", "Resource": f"arn:aws:s3:::{BUCKET}/catalogos/*"},
            {"Sid": "LeerDatosIngestas", "Effect": "Allow", "Action": "s3:GetObject", "Resource": [
                "arn:aws:s3:::integraciones-ia/clean/tv-dev-ing-invias-consulta767/*",
                "arn:aws:s3:::integraciones-ia/raw/tv-dev-ing-invias-ansv-waze/*"]},
            {"Sid": "ListarWaze", "Effect": "Allow", "Action": "s3:ListBucket", "Resource": "arn:aws:s3:::integraciones-ia",
             "Condition": {"StringLike": {"s3:prefix": ["raw/tv-dev-ing-invias-ansv-waze/*", "clean/tv-dev-ing-invias-consulta767/*"]}}},
        ]}})


def rol_gateway(lambda_arn):
    return rol(ROL_GATEWAY, confianza_servicio("bedrock-agentcore.amazonaws.com", {
        "StringEquals": {"aws:SourceAccount": CUENTA},
        "ArnLike": {"aws:SourceArn": f"arn:aws:bedrock-agentcore:{REGION}:{CUENTA}:gateway/{GATEWAY}-*"}}),
        {"vial-novedades-invocar-herramientas": {"Version": "2012-10-17", "Statement": [
            {"Effect": "Allow", "Action": "lambda:InvokeFunction", "Resource": lambda_arn}]}})


def rol_harness(gateway_arn):
    rt = f"arn:aws:logs:{REGION}:{CUENTA}:log-group:/aws/bedrock-agentcore/runtimes"
    return rol(ROL_HARNESS, confianza_servicio("bedrock-agentcore.amazonaws.com", {
        "StringEquals": {"aws:SourceAccount": CUENTA},
        "ArnLike": {"aws:SourceArn": f"arn:aws:bedrock-agentcore:{REGION}:{CUENTA}:*"}}),
        {"vial-novedades-harness": {"Version": "2012-10-17", "Statement": [
            {"Sid": "Modelo", "Effect": "Allow", "Action": ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"],
             "Resource": ["arn:aws:bedrock:*::foundation-model/*", "arn:aws:bedrock:::foundation-model/*",
                          f"arn:aws:bedrock:{REGION}:{CUENTA}:inference-profile/*"]},
            {"Sid": "Gateway", "Effect": "Allow", "Action": "bedrock-agentcore:InvokeGateway", "Resource": gateway_arn},
            {"Sid": "EcrToken", "Effect": "Allow", "Action": ["ecr:GetAuthorizationToken", "ecr-public:GetAuthorizationToken", "sts:GetServiceBearerToken"], "Resource": "*"},
            {"Sid": "EcrImagenHarness", "Effect": "Allow", "Action": ["ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer", "ecr:BatchCheckLayerAvailability"],
             "Resource": f"arn:aws:ecr:{REGION}:*:repository/harness-*"},
            {"Sid": "XRay", "Effect": "Allow", "Action": ["xray:PutTraceSegments", "xray:PutTelemetryRecords", "xray:GetSamplingRules", "xray:GetSamplingTargets"], "Resource": "*"},
            {"Sid": "LogsGrupo", "Effect": "Allow", "Action": ["logs:CreateLogGroup", "logs:DescribeLogStreams"], "Resource": f"{rt}/harness_{HARNESS}-*"},
            {"Sid": "LogsDescribir", "Effect": "Allow", "Action": "logs:DescribeLogGroups", "Resource": f"arn:aws:logs:{REGION}:{CUENTA}:log-group:*"},
            {"Sid": "LogsFlujo", "Effect": "Allow", "Action": ["logs:CreateLogStream", "logs:PutLogEvents"], "Resource": f"{rt}/harness_{HARNESS}-*:log-stream:*"},
            {"Sid": "LogsPolitica", "Effect": "Allow", "Action": "logs:PutResourcePolicy", "Resource": f"{rt}/harness_{HARNESS}-*"},
            {"Sid": "Metricas", "Effect": "Allow", "Action": "cloudwatch:PutMetricData", "Resource": "*",
             "Condition": {"StringEquals": {"cloudwatch:namespace": "bedrock-agentcore"}}},
            {"Sid": "IdentidadCarga", "Effect": "Allow", "Action": ["bedrock-agentcore:GetWorkloadAccessToken", "bedrock-agentcore:GetWorkloadAccessTokenForJWT"],
             "Resource": [f"arn:aws:bedrock-agentcore:{REGION}:{CUENTA}:workload-identity-directory/default",
                          f"arn:aws:bedrock-agentcore:{REGION}:{CUENTA}:workload-identity-directory/default/workload-identity/harness_{HARNESS}-*"]},
        ]}})


# ── Lambda ───────────────────────────────────────────────────────────────────
def funcion(rol_arn):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.write(os.path.join(BASE, "herramientas", "lambda_function.py"), "lambda_function.py")
    codigo = buf.getvalue()
    config = dict(Runtime="python3.12", Handler="lambda_function.lambda_handler", Role=rol_arn, Timeout=60, MemorySize=1024,
                  Description="Herramientas MCP del agente de novedades viales de Valeri (solo lectura)",
                  Environment={"Variables": {"DATOS_BUCKET": BUCKET, "FRANJA_KM": "12", "MAX_EVENTOS": "12"}})
    try:
        lam.get_function(FunctionName=LAMBDA)
        lam.update_function_code(FunctionName=LAMBDA, ZipFile=codigo)
        lam.get_waiter("function_updated_v2").wait(FunctionName=LAMBDA)
        lam.update_function_configuration(FunctionName=LAMBDA, **config)
        lam.get_waiter("function_updated_v2").wait(FunctionName=LAMBDA)
        log("lambda actualizada", LAMBDA)
    except lam.exceptions.ResourceNotFoundException:
        for intento in range(10):  # el rol recién creado tarda en propagarse
            try:
                lam.create_function(FunctionName=LAMBDA, Code={"ZipFile": codigo}, Tags=TAGS, **config)
                break
            except ClientError as e:
                if "role" not in str(e).lower() or intento == 9:
                    raise
                time.sleep(6)
        lam.get_waiter("function_active_v2").wait(FunctionName=LAMBDA)
        log("lambda creada", LAMBDA)
    return lam.get_function(FunctionName=LAMBDA)["Configuration"]["FunctionArn"]


# ── Gateway ──────────────────────────────────────────────────────────────────
def gateway(rol_arn):
    existente = next((g for g in ac.list_gateways()["items"] if g["name"] == GATEWAY), None)
    if existente:
        gid = existente["gatewayId"]
        log("gateway existe", gid)
    else:
        for intento in range(10):
            try:
                gid = ac.create_gateway(name=GATEWAY, description="Herramientas de novedades viales (INVÍAS, Waze, corredores SICETAC) para el agente vial de Valeri",
                                        roleArn=rol_arn, protocolType="MCP", authorizerType="AWS_IAM", tags=TAGS)["gatewayId"]
                break
            except ClientError as e:
                if intento == 9 or "role" not in str(e).lower():
                    raise
                time.sleep(6)
        log("gateway creado", gid)
    esperar(lambda: ac.get_gateway(gatewayIdentifier=gid)["status"], {"READY"}, que="gateway")
    return ac.get_gateway(gatewayIdentifier=gid)


def target(gid, lambda_arn):
    esquema = json.load(open(os.path.join(BASE, "agente", "herramientas.json"), encoding="utf-8"))
    conf = {"mcp": {"lambda": {"lambdaArn": lambda_arn, "toolSchema": {"inlinePayload": esquema}}}}
    cred = [{"credentialProviderType": "GATEWAY_IAM_ROLE"}]
    existente = next((t for t in ac.list_gateway_targets(gatewayIdentifier=gid)["items"] if t["name"] == TARGET), None)
    if existente:
        ac.update_gateway_target(gatewayIdentifier=gid, targetId=existente["targetId"], name=TARGET,
                                 description="Corredores estándar y novedades viales", targetConfiguration=conf,
                                 credentialProviderConfigurations=cred)
        tid = existente["targetId"]
        log("target actualizado", tid)
    else:
        tid = ac.create_gateway_target(gatewayIdentifier=gid, name=TARGET, description="Corredores estándar y novedades viales",
                                       targetConfiguration=conf, credentialProviderConfigurations=cred)["targetId"]
        log("target creado", tid)
    esperar(lambda: ac.get_gateway_target(gatewayIdentifier=gid, targetId=tid)["status"], {"READY"}, que="target")


# ── Harness ──────────────────────────────────────────────────────────────────
def harness(rol_arn, gw):
    prompt = open(os.path.join(BASE, "agente", "prompt.txt"), encoding="utf-8").read()
    datos = dict(
        executionRoleArn=rol_arn,
        model={"bedrockModelConfig": {"modelId": MODELO, "maxTokens": 3500, "temperature": 0.0, "apiFormat": "converse_stream"}},
        systemPrompt=[{"text": prompt}],
        tools=[{"type": "agentcore_gateway", "name": gw["gatewayId"],
                "config": {"agentCoreGateway": {"gatewayArn": gw["gatewayArn"], "outboundAuth": {"awsIam": {}}}}}],
        allowedTools=[f'@{gw["gatewayId"]}'],
        truncation={"strategy": "summarization", "config": {"summarization": {"summaryRatio": 0.3, "preserveRecentMessages": 10}}},
        memory={"disabled": {}}, maxIterations=6, timeoutSeconds=90,
        environment={"agentCoreRuntimeEnvironment": {"lifecycleConfiguration": {"idleRuntimeSessionTimeout": 900, "maxLifetime": 28800},
                                                     "networkConfiguration": {"networkMode": "PUBLIC"}}},
    )
    existente = next((h for h in ac.list_harnesses()["harnesses"] if h["harnessName"] == HARNESS), None)
    if existente and "FAIL" in str(existente.get("status")) and existente.get("harnessVersion") in ("1", 1):
        # Creación fallida del propio harness vial (p. ej. rol IAM aún sin propagar): se borra y se recrea.
        log("harness propio en", existente["status"], "-> se borra y se recrea", existente["harnessId"])
        ac.delete_harness(harnessId=existente["harnessId"])
        for _ in range(60):
            if not any(h["harnessName"] == HARNESS for h in ac.list_harnesses()["harnesses"]):
                break
            time.sleep(5)
        existente = None
    if existente:
        hid = existente["harnessId"]
        ac.update_harness(**solo_parametros("UpdateHarness", dict(datos, harnessId=hid)))
        log("harness actualizado", hid)
    else:
        for intento in range(10):
            try:
                hid = ac.create_harness(**solo_parametros("CreateHarness", dict(datos, harnessName=HARNESS, tags=TAGS)))["harness"]["harnessId"]
                break
            except ClientError as e:
                if intento == 9 or "role" not in str(e).lower():
                    raise
                time.sleep(8)
        log("harness creado", hid)
    esperar(lambda: ac.get_harness(harnessId=hid)["harness"]["status"], {"READY"}, intentos=120, que="harness")
    return ac.get_harness(harnessId=hid)["harness"]


def endpoint_produccion(h, promover):
    eps = {e["endpointName"]: e for e in ac.list_harness_endpoints(harnessId=h["harnessId"])["endpoints"]}
    version = str(h["harnessVersion"])
    if "produccion" not in eps:
        ac.create_harness_endpoint(harnessId=h["harnessId"], endpointName="produccion", targetVersion=version,
                                   description=f"Producción. {MODELO}, v{version}", tags=TAGS)
        log("endpoint produccion creado en la versión", version)
    elif promover and eps["produccion"].get("liveVersion") != version:
        ac.update_harness_endpoint(**solo_parametros("UpdateHarnessEndpoint", dict(
            harnessId=h["harnessId"], endpointName="produccion", targetVersion=version, description=f"Producción. {MODELO}, v{version}")))
        log("endpoint produccion movido a la versión", version)
    else:
        log("endpoint produccion sin cambios (versión en vivo:", eps["produccion"].get("liveVersion"), ")")
    esperar(lambda: next(e for e in ac.list_harness_endpoints(harnessId=h["harnessId"])["endpoints"]
                         if e["endpointName"] == "produccion")["status"], {"READY"}, intentos=120, que="endpoint")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--promover", action="store_true", help="mover el endpoint produccion a la última versión")
    ap.add_argument("--solo-bucket", action="store_true")
    a = ap.parse_args()
    bucket()
    if a.solo_bucket:
        return
    lambda_arn = funcion(rol_lambda())
    gw_prov = gateway(rol_gateway(lambda_arn))
    target(gw_prov["gatewayId"], lambda_arn)
    rol_h = rol_harness(gw_prov["gatewayArn"])
    time.sleep(20)  # IAM tarda en propagar un rol nuevo; AgentCore lo valida al crear el harness
    h = harness(rol_h, gw_prov)
    endpoint_produccion(h, a.promover)
    salida = {"harness_arn": h["arn"], "harness_version": h["harnessVersion"], "gateway_arn": gw_prov["gatewayArn"],
              "lambda_arn": lambda_arn, "bucket": BUCKET, "modelo": MODELO}
    json.dump(salida, open(os.path.join(BASE, "salida-despliegue.json"), "w", encoding="utf-8"), indent=2)
    log("LISTO", json.dumps(salida))


if __name__ == "__main__":
    main()
