"""
Construye los catálogos del agente de novedades viales y los sube al bucket del stack vial.

  municipios.json  ← DIVIPOLA con coordenadas (datos.gov.co, recurso gdxc-w37w).
  corredores.json  ← SICETAC (SOLO LECTURA): una ruta por pareja origen–destino, la de VIAESTANDAR = 'SI'.
                     Las rutas alternas (VIAESTANDAR = 'NO') se descartan.

No modifica SICETAC ni ningún otro recurso: solo descarga el parquet y escribe en el bucket vial.

Uso:
  python construir_catalogos.py --bucket <bucket de catálogos del stack vial> \
      --parquet s3://<bucket del datalake>/pruebassicetac/SICETAC_AAAAMMDD.parquet
Requiere: boto3, pyarrow, pandas. Credenciales de AWS en el entorno.
"""
import argparse
import json
import math
import os
import re
import ssl
import tempfile
import unicodedata
import urllib.request

import boto3

DIVIPOLA_URL = "https://www.datos.gov.co/resource/gdxc-w37w.json?$limit=5000"

# Nombres que aparecen en SICETAC y no coinciden con DIVIPOLA (corregimientos o nombres antiguos)
ALIAS = {
    "MARIQUITA": "SAN SEBASTIAN DE MARIQUITA", "GUAYABAL": "ARMERO", "EL DIFICIL": "ARIGUANI", "DON MATIAS": "DONMATIAS",
    "PIENDAMO": "PIENDAMO TUNIA", "EL BORDO": "PATIA", "SANTAFE DE ANTIOQUIA": "SANTA FE DE ANTIOQUIA",
    "LA APARTADA Y LA FRONTERA": "LA APARTADA", "SAN JUAN DE PASTO": "PASTO", "BOGOTA": "BOGOTA D C",
    "CUCUTA": "SAN JOSE DE CUCUTA", "BUGA": "GUADALAJARA DE BUGA", "CARTAGENA": "CARTAGENA DE INDIAS",
    "TUMACO": "SAN ANDRES DE TUMACO", "MOMPOS": "SANTA CRUZ DE MOMPOX", "MOMPOX": "SANTA CRUZ DE MOMPOX",
    "CERRITO": "EL CERRITO", "PUERTO SALGAR": "PUERTO SALGAR", "VILLA DEL ROSARIO": "VILLA DEL ROSARIO",
}


def norm(s):
    s = unicodedata.normalize("NFD", str(s or "")).encode("ascii", "ignore").decode().upper()
    s = re.sub(r"[^A-Z0-9 ]", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def km(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * 6371 * math.asin(math.sqrt(h))


def descargar_divipola(cafile=None):
    ctx = ssl.create_default_context(cafile=cafile)
    if cafile:  # CA de un proxy corporativo sin AKI: se sigue verificando la cadena, sin la regla estricta
        ctx.verify_flags &= ~ssl.VERIFY_X509_STRICT
    filas = json.loads(urllib.request.urlopen(DIVIPOLA_URL, context=ctx, timeout=120).read())
    municipios = []
    for x in filas:
        try:
            lat = float(str(x["latitud"]).replace(",", "."))
            lon = float(str(x["longitud"]).replace(",", "."))
        except (KeyError, ValueError):
            continue
        municipios.append({"divipola": str(x["cod_mpio"]).zfill(5), "municipio": x["nom_mpio"], "departamento": x["dpto"],
                           "lat": round(lat, 6), "lon": round(lon, 6)})
    return municipios


def construir_corredores(parquet_local, municipios):
    import pyarrow.parquet as pq
    df = pq.read_table(parquet_local, columns=["ORIGEN", "NOMORIGEN", "DESTINO", "NOMDESTINO", "RUTASID", "VIAESTANDAR",
                                               "KILOMETROS", "HORASRECORRIDO", "VIA"]).to_pandas()
    df = df.drop_duplicates(["ORIGEN", "DESTINO", "RUTASID"])
    # Una pareja de municipios puede tener varias rutas "estándar" hacia distintos centros poblados
    # (ej.: Bogotá → Cartagena cabecera 13001000 y → Pasacaballos 13001009). La principal es la de cabecera a cabecera
    # (códigos terminados en 000); las demás rutas de la misma pareja se guardan como alternas.
    cab = lambda s: s.astype("int64").astype(str).str.endswith("000")
    df = df.assign(_std=(df["VIAESTANDAR"] == "SI"), _cab=(cab(df["ORIGEN"]) & cab(df["DESTINO"])).astype(int))
    df = df.sort_values(["_std", "_cab"], ascending=False)  # estándar y cabecera primero
    por_cod = {m["divipola"]: m for m in municipios}
    por_nombre = {}
    for m in municipios:
        por_nombre.setdefault(norm(m["municipio"]), []).append(m)

    def buscar(nombre, previo, destino):
        n = norm(nombre)
        n = ALIAS.get(n, n)
        cands = por_nombre.get(n, [])
        if not cands and len(n) >= 4:  # nombre recortado en la fuente ("San Alb") o compuesto
            cands = [m for k, ms in por_nombre.items() if k.startswith(n) or re.search(rf"\b{re.escape(n)}\b", k) for m in ms]
        if not cands:
            return None
        m = min(cands, key=lambda c: km(previo, (c["lat"], c["lon"])) + 0.3 * km((c["lat"], c["lon"]), destino))
        return m if km(previo, (m["lat"], m["lon"])) <= 350 else None

    corredores, sin_resolver, por_par, alternas = [], {}, {}, {}
    for _, r in df.iterrows():
        o = por_cod.get(str(int(r["ORIGEN"]))[:-3].zfill(5))
        d = por_cod.get(str(int(r["DESTINO"]))[:-3].zfill(5))
        if not o or not d:
            continue
        nodos = [o]
        texto = str(r["VIA"] or "")
        partes = [] if re.search(r"RUTA|PASO|CAMBIA", texto, re.I) else [x.strip() for x in texto.split(",") if x.strip()]
        for nombre in partes:
            m = buscar(nombre, (nodos[-1]["lat"], nodos[-1]["lon"]), (d["lat"], d["lon"]))
            if not m:
                sin_resolver[nombre] = sin_resolver.get(nombre, 0) + 1
                continue
            if m["divipola"] not in {x["divipola"] for x in nodos} and m["divipola"] != d["divipola"]:
                nodos.append(m)
        nodos.append(d)
        par = (o["divipola"], d["divipola"])
        if r["VIAESTANDAR"] != "SI" or par in por_par:  # alterna (o 2.ª estándar de la pareja): se nombra, no se rastrea
            limpio = texto.strip() if norm(texto) not in {"", "NAN", "NONE", "NULL"} else ""
            por = [n["municipio"] for n in nodos[1:-1]] or ([limpio] if limpio else [])
            alternas.setdefault(par, []).append({"ruta_sicetac": int(r["RUTASID"]), "por": por,
                                                 "kilometros": float(r["KILOMETROS"] or 0), "horas": float(r["HORASRECORRIDO"] or 0)})
            continue
        salida, acum = [], 0.0
        for i, n in enumerate(nodos):
            if i:
                acum += km((nodos[i - 1]["lat"], nodos[i - 1]["lon"]), (n["lat"], n["lon"]))
            salida.append({"orden": i, "municipio": n["municipio"], "departamento": n["departamento"], "divipola": n["divipola"],
                           "lat": n["lat"], "lon": n["lon"], "km_aprox": round(acum)})
        corredores.append({"origen_divipola": o["divipola"], "destino_divipola": d["divipola"], "origen": r["NOMORIGEN"],
                           "destino": r["NOMDESTINO"], "ruta_sicetac": int(r["RUTASID"]), "kilometros": float(r["KILOMETROS"] or 0),
                           "horas": float(r["HORASRECORRIDO"] or 0), "nodos": salida})
        por_par[par] = corredores[-1]
    for par, lista in alternas.items():
        if par in por_par:
            vistas, unicas = {tuple(n["municipio"] for n in por_par[par]["nodos"][1:-1])}, []  # sin repetir la principal
            for a in sorted(lista, key=lambda x: x["kilometros"]):
                clave = tuple(a["por"])
                if clave not in vistas:
                    vistas.add(clave)
                    unicas.append(a)
            por_par[par]["alternas"] = unicas[:6]
    print("corredores con rutas alternas:", sum(1 for c in corredores if c.get("alternas")))
    return corredores, sin_resolver


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bucket", required=True)
    ap.add_argument("--parquet", required=True, help="s3://bucket/clave del parquet SICETAC (solo lectura)")
    ap.add_argument("--cafile", default=os.environ.get("AWS_CA_BUNDLE"))
    a = ap.parse_args()
    s3 = boto3.client("s3")
    municipios = descargar_divipola(a.cafile)
    print("municipios:", len(municipios))
    b, k = a.parquet[5:].split("/", 1)
    with tempfile.TemporaryDirectory() as tmp:
        local = os.path.join(tmp, "sicetac.parquet")
        s3.download_file(b, k, local)
        corredores, sin = construir_corredores(local, municipios)
    print("corredores estándar:", len(corredores))
    print("nombres sin resolver (top 15):", sorted(sin.items(), key=lambda x: -x[1])[:15])
    import time
    for nombre, datos in (("municipios.json", municipios), ("corredores.json", corredores)):
        cuerpo = json.dumps(datos, ensure_ascii=False).encode("utf-8")
        for intento in range(5):  # la red del servidor tiene caídas cortas de DNS
            try:
                s3.put_object(Bucket=a.bucket, Key=f"catalogos/{nombre}", Body=cuerpo, ContentType="application/json")
                break
            except Exception as exc:
                print("reintento subida", nombre, type(exc).__name__)
                time.sleep(15 * (intento + 1))
        else:
            raise RuntimeError(f"no se pudo subir {nombre}")
        print("subido", nombre)


if __name__ == "__main__":
    main()
