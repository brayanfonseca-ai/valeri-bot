"""
vial-novedades-herramientas — herramientas MCP del agente de novedades viales de Valeri.

Herramientas (las publica el AgentCore Gateway `vial-novedades-gateway`):
  - novedades_corredor(origen, destino): corredor ESTÁNDAR de SICETAC (nunca rutas alternas) y las novedades
    vigentes que caen dentro de una franja alrededor de ese corredor, en orden de recorrido.
  - novedades_lugar(lugar): novedades vigentes cerca de un municipio o sobre una vía/sector nombrado.
  - estado_fuentes(): hora de la última actualización de cada fuente.

Todas responden con el mismo sobre (contrato v1):
  {ok, version, generado_en, consulta, fuentes[], total, datos[], advertencias[], error, ...}
El código calcula (corredor, distancia, criticidad, orden); el agente solo redacta.
Solo lectura: no escribe en ningún bucket ni tabla.
"""
import json
import logging
import math
import os
import re
import time
import unicodedata
from datetime import datetime, timedelta, timezone

import boto3

logger = logging.getLogger()
logger.setLevel(logging.INFO)

S3 = boto3.client("s3")
DATOS_BUCKET = os.environ["DATOS_BUCKET"]
CATALOGO_CORREDORES = os.environ.get("CATALOGO_CORREDORES", "catalogos/corredores.json")
CATALOGO_MUNICIPIOS = os.environ.get("CATALOGO_MUNICIPIOS", "catalogos/municipios.json")
FUENTES_BUCKET = os.environ.get("FUENTES_BUCKET", "integraciones-ia")
INVIAS_PREFIJO = os.environ.get("INVIAS_PREFIJO", "clean/tv-dev-ing-invias-consulta767").strip("/")
WAZE_PREFIJO = os.environ.get("WAZE_PREFIJO", "raw/tv-dev-ing-invias-ansv-waze").strip("/")
FRANJA_KM = float(os.environ.get("FRANJA_KM", "12"))
RADIO_LUGAR_KM = float(os.environ.get("RADIO_LUGAR_KM", "15"))
RADIO_CIUDAD_KM = float(os.environ.get("RADIO_CIUDAD_KM", "20"))
DIAS_RECIENTES = int(os.environ.get("DIAS_RECIENTES", "30"))
DIAS_ACTUALIZADA = int(os.environ.get("DIAS_ACTUALIZADA", "7"))
DIAS_SEMANA = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"]
MESES_CORTOS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"]
MAX_EVENTOS = int(os.environ.get("MAX_EVENTOS", "12"))
WAZE_HORAS = int(os.environ.get("WAZE_HORAS", "6"))
TZ = timezone(timedelta(hours=-5))
VERSION = "v1"

_cache = {}

ORDEN_CRITICIDAD = {"CRITICA": 0, "ALTA": 1, "MEDIA": 2, "BAJA": 3, "INFORMATIVA": 4}
ICONO = {"CRITICA": "🔴", "ALTA": "🟠", "MEDIA": "🟡", "BAJA": "🟢", "INFORMATIVA": "ℹ️"}

# Categorías INVÍAS (capa 0) -> (tipo, criticidad)
CATEGORIAS_INVIAS = {
    "CIERRE TOTAL": ("CIERRE_TOTAL", "CRITICA"),
    "CIERRE TOTAL PREVENTIVO": ("CIERRE_TOTAL", "CRITICA"),
    "CIERRE TEMPORAL": ("CIERRE_PARCIAL", "ALTA"),
    "CIERRE PARCIAL": ("CIERRE_PARCIAL", "ALTA"),
    "PASO A UN CARRIL": ("CIERRE_PARCIAL", "ALTA"),
    "PASO RESTRINGIDO": ("CIERRE_PARCIAL", "ALTA"),
    "PASO ALTERNADO": ("CIERRE_PARCIAL", "ALTA"),
    "CIERRE INTERMITENTE": ("CIERRE_PARCIAL", "ALTA"),
    "CIERRES ESPORADICOS": ("CIERRE_PARCIAL", "ALTA"),
    "CIERRE PROGRAMADO": ("CIERRE_PROGRAMADO", "MEDIA"),
    "CIERRE PREVENTIVO": ("CIERRE_PROGRAMADO", "MEDIA"),
    "MANEJO DE TRAFICO": ("OBRA", "MEDIA"),
    "RESTRICCION DE CARGA": ("RESTRICCION_CARGA", "MEDIA"),
}
# Impacto Waze (ingesta actual) -> criticidad
IMPACTO_WAZE = {"CRITICO": "CRITICA", "ALTO": "ALTA", "MEDIO": "MEDIA", "BAJO": "BAJA", "INFORMATIVO": "INFORMATIVA"}
WAZE_CATEGORIAS_UTILES = {"ACCIDENTE", "ACCIDENTE GRAVE", "CIERRE VIAL", "CIERRE PARCIAL", "CONGESTION SEVERA",
                          "INUNDACION", "LLUVIA FUERTE", "NIEBLA", "VEHICULO DETENIDO", "OBJETO EN VIA"}

# Nombres que la gente escribe y no coinciden con el nombre oficial DIVIPOLA
ALIAS_LUGAR = {
    "BOGOTA": "BOGOTA D C", "BTA": "BOGOTA D C", "CUCUTA": "SAN JOSE DE CUCUTA", "BUGA": "GUADALAJARA DE BUGA",
    "MARIQUITA": "SAN SEBASTIAN DE MARIQUITA", "CARTAGENA": "CARTAGENA DE INDIAS", "PASTO": "PASTO",
    "SANTA FE DE ANTIOQUIA": "SANTA FE DE ANTIOQUIA", "SANTAFE DE ANTIOQUIA": "SANTA FE DE ANTIOQUIA",
    "DON MATIAS": "DONMATIAS", "PIENDAMO": "PIENDAMO TUNIA", "TUMACO": "SAN ANDRES DE TUMACO",
    "MOMPOS": "SANTA CRUZ DE MOMPOX", "MOMPOX": "SANTA CRUZ DE MOMPOX", "MEDALLO": "MEDELLIN",
}


# ── utilidades ──────────────────────────────────────────────────────────────
def norm(texto):
    s = unicodedata.normalize("NFD", str(texto or "")).encode("ascii", "ignore").decode().upper()
    s = re.sub(r"[^A-Z0-9 ]", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def titulo(texto):
    t = str(texto or "").strip().title()
    t = re.sub(r"\bD\.?\s?C\.?$", "D. C.", t)
    for p in (" De ", " Del ", " La ", " El ", " Los ", " Las ", " Y "):
        t = t.replace(p, p.lower())
    return t


def ahora():
    return datetime.now(TZ)


def hora_12(hhmm):
    """'08:54' -> '8:54 a. m.'"""
    try:
        h, m = int(str(hhmm)[:2]), int(str(hhmm)[3:5])
    except ValueError:
        return ""
    sufijo = "a. m." if h < 12 else "p. m."
    return f"{(h % 12) or 12}:{m:02d} {sufijo}"


def fecha_corta(fecha, hora=None):
    """'2026-11-27', '08:54:00' -> 'hoy, 8:54 a. m.' / 'ayer, …' / '27 nov, 8:54 a. m.'"""
    try:
        d = datetime.strptime(str(fecha)[:10], "%Y-%m-%d").date()
    except ValueError:
        return None
    dias = (ahora().date() - d).days
    texto = "hoy" if dias == 0 else "ayer" if dias == 1 else f"{d.day} {MESES_CORTOS[d.month - 1]}" + (f" {d.year}" if d.year != ahora().year else "")
    h = hora_12(hora) if hora and not str(hora).startswith("00:00") else ""
    return f"{texto}, {h}" if h else texto


def resumen_texto(texto, maximo=170):
    """Descripción corta: quita el prefijo repetido 'En la vía X, …' y corta en el fin de una frase."""
    t = re.sub(r"\s+", " ", str(texto or "")).strip()
    t = re.sub(r"^(en la v[ií]a|v[ií]a)\s+[^,]{3,80},\s*", "", t, flags=re.I)
    t = re.sub(r"\b(resoluci[oó]n|c[oó]digo vial|c[oó]digo\s+\d).*$", "", t, flags=re.I).strip(" .;,")
    t = t[:1].upper() + t[1:] if t else t
    if len(t) <= maximo:
        return t
    corte = t.rfind(". ", 0, maximo)
    return (t[:corte + 1] if corte > 60 else t[:maximo].rsplit(" ", 1)[0] + "…").strip()


def leer_json_s3(bucket, clave):
    cuerpo = S3.get_object(Bucket=bucket, Key=clave)["Body"].read().decode("utf-8")
    cuerpo = cuerpo.strip()
    if not cuerpo:
        return []
    try:  # JSON normal (lista u objeto)
        dato = json.loads(cuerpo)
        return dato if isinstance(dato, list) else [dato]
    except json.JSONDecodeError:  # JSON Lines (una fila por línea)
        return [json.loads(x) for x in cuerpo.splitlines() if x.strip()]


def en_cache(clave, ttl, cargar):
    item = _cache.get(clave)
    if item and time.time() - item[0] < ttl:
        return item[1]
    valor = cargar()
    _cache[clave] = (time.time(), valor)
    return valor


def km_entre(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * 6371 * math.asin(math.sqrt(h))


def distancia_a_corredor(punto, nodos):
    """(distancia mínima en km al trazado, índice del tramo, km desde el origen)."""
    lat0 = math.radians(punto[0])
    def xy(p):
        return (math.radians(p[1]) * math.cos(lat0) * 6371, math.radians(p[0]) * 6371)
    px, py = xy(punto)
    mejor = (float("inf"), 0, 0.0)
    for i in range(len(nodos) - 1):
        ax, ay = xy((nodos[i]["lat"], nodos[i]["lon"]))
        bx, by = xy((nodos[i + 1]["lat"], nodos[i + 1]["lon"]))
        dx, dy = bx - ax, by - ay
        largo2 = dx * dx + dy * dy
        t = 0.0 if largo2 == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / largo2))
        cx, cy = ax + t * dx, ay + t * dy
        d = math.hypot(px - cx, py - cy)
        if d < mejor[0]:
            mejor = (d, i, nodos[i].get("km_aprox", 0) + t * math.sqrt(largo2))
    return mejor


# ── catálogos ───────────────────────────────────────────────────────────────
def catalogos():
    def cargar():
        municipios = leer_json_s3(DATOS_BUCKET, CATALOGO_MUNICIPIOS)
        corredores = leer_json_s3(DATOS_BUCKET, CATALOGO_CORREDORES)
        por_par = {(c["origen_divipola"], c["destino_divipola"]): c for c in corredores}
        popularidad = {}
        for c in corredores:
            for k in (c["origen_divipola"], c["destino_divipola"]):
                popularidad[k] = popularidad.get(k, 0) + 1
        for m in municipios:
            m["n"] = norm(m["municipio"])
            m["nd"] = norm(m["departamento"])
            m["pop"] = popularidad.get(m["divipola"], 0)
        return {"municipios": municipios, "por_par": por_par}
    return en_cache("catalogos", 6 * 3600, cargar)


def candidatos_lugar(texto):
    """Municipios que corresponden a lo que escribió el usuario, del más probable al menos probable."""
    cat = catalogos()
    q = norm(texto)
    q = re.sub(r"^(DE|DESDE|HASTA|A|PARA|EN|LA CIUDAD DE|EL MUNICIPIO DE)\s+", "", q)
    q = ALIAS_LUGAR.get(q, q)
    if not q:
        return []
    exactos, contienen = [], []
    for m in cat["municipios"]:
        nombre_dep = f'{m["n"]} {m["nd"]}'
        if m["n"] == q or nombre_dep == q:
            exactos.append(m)
        elif re.search(rf"\b{re.escape(q)}\b", m["n"]) or (len(q) > len(m["n"]) + 3 and q.startswith(m["n"] + " ")
                                                         and re.search(rf"\b{re.escape(q[len(m['n']) + 1:])}", m["nd"])):
            contienen.append(m)
    lista = exactos or contienen
    return sorted(lista, key=lambda m: -m["pop"])


def sugerencias_lugar(texto):
    """Si no hubo coincidencia, prueba quitando palabras del final ("Pitalito del Cauca" -> "Pitalito")."""
    palabras = norm(texto).split()
    for n in range(len(palabras) - 1, 0, -1):
        cands = candidatos_lugar(" ".join(palabras[:n]))
        if cands:
            return [f'{titulo(m["municipio"])} ({titulo(m["departamento"])})' for m in cands[:4]]
    return []


def ficha_lugar(m):
    return {"municipio": titulo(m["municipio"]), "departamento": titulo(m["departamento"]), "divipola": m["divipola"]}


def resolver_corredor(origen, destino):
    co, cd = candidatos_lugar(origen), candidatos_lugar(destino)
    if not co or not cd:
        falta = origen if not co else destino
        return None, {"codigo": "LUGAR_NO_ENCONTRADO", "mensaje": f'No encontré el municipio "{falta}".',
                      "sugerencias": sugerencias_lugar(falta)}
    por_par = catalogos()["por_par"]
    for o in co[:6]:
        for d in cd[:6]:
            c = por_par.get((o["divipola"], d["divipola"]))
            if c:
                return c, None
            inv = por_par.get((d["divipola"], o["divipola"]))
            if inv:
                nodos = list(reversed(inv["nodos"]))
                total = nodos[0].get("km_aprox", 0)
                nodos = [dict(n, orden=i, km_aprox=round(total - n.get("km_aprox", 0))) for i, n in enumerate(nodos)]
                alternas = [dict(a, por=list(reversed(a.get("por") or []))) for a in inv.get("alternas") or []]
                return dict(inv, origen=inv["destino"], destino=inv["origen"], origen_divipola=d["divipola"],
                            destino_divipola=o["divipola"], nodos=nodos, alternas=alternas), None
    if len(co) > 1 or len(cd) > 1:
        amb = co if len(co) > 1 else cd
        return None, {"codigo": "LUGAR_AMBIGUO", "mensaje": "Hay varios municipios con ese nombre.",
                      "sugerencias": [f'{titulo(m["municipio"])} ({titulo(m["departamento"])})' for m in amb[:5]]}
    return None, {"codigo": "CORREDOR_NO_ENCONTRADO",
                  "mensaje": f'No tengo un corredor registrado de {titulo(co[0]["municipio"])} a {titulo(cd[0]["municipio"])}.',
                  "sugerencias": [], "origen": ficha_lugar(co[0]), "destino": ficha_lugar(cd[0])}


# ── fuentes de eventos ──────────────────────────────────────────────────────
# INVÍAS #767 en vivo (FeatureServer público, sin clave). Es la misma fuente que usan traficoahora.co y el
# mapa de INVÍAS; la copia en S3 queda solo de respaldo si el servicio no responde.
INVIAS_URL = os.environ.get("INVIAS_URL", "https://hermes2.invias.gov.co/server/rest/services/N_767/Consulta767/FeatureServer/0/query")
TIPOS_767 = {1: "Cierre Programado", 2: "Cierre Total", 3: "Paso a un Carril", 4: "Paso Alternado", 5: "Paso Restringido",
             6: "Plan Retorno", 7: "Restricción de Carga", 8: "Congestión Vehicular", 10: "Manejo de Tráfico",
             11: "Cierre Temporal", 12: "Cierre Parcial", 13: "Cierres Esporádicos", 14: "Cierre Preventivo",
             15: "Cierre Intermitente", 16: "Cierre Total Preventivo", 17: "Contraflujo", 18: "Reversible"}
CAUSAS_767 = {1: "accidente", 2: "deslizamiento", 3: "orden público", 4: "mantenimiento vial", 5: "pérdida de la banca",
              6: "vehículo varado", 7: "alto flujo vehicular", 8: "derrumbe", 9: "manifestación", 10: "desbordamiento de río",
              11: "rescate de vehículo", 12: "carga extradimensionada", 13: "caída de piedras", 14: "caída de red eléctrica",
              16: "limpieza de vía", 17: "maquinaria en la vía", 18: "falla en puente", 19: "caída de árbol",
              20: "estabilización de talud", 21: "derrame de combustible", 23: "diligencia judicial", 24: "evento deportivo",
              27: "evento especial", 28: "material en la vía"}
CRITICIDAD_CAUSA = {1: "ALTA", 2: "ALTA", 3: "ALTA", 5: "ALTA", 8: "ALTA", 9: "ALTA", 10: "ALTA", 13: "ALTA", 18: "ALTA"}
DEPTOS_767 = {"05": "Antioquia", "08": "Atlántico", "11": "Planta Central", "13": "Bolívar", "15": "Boyacá", "17": "Caldas",
              "18": "Caquetá", "19": "Cauca", "20": "Cesar", "23": "Córdoba", "25": "Cundinamarca", "27": "Chocó", "41": "Huila",
              "44": "La Guajira", "47": "Magdalena", "50": "Meta", "52": "Nariño", "54": "Norte de Santander",
              "54498": "Norte de Santander", "63": "Quindío", "66": "Risaralda", "68": "Santander", "70": "Sucre", "73": "Tolima",
              "76": "Valle del Cauca", "79": "Arauca", "85": "Casanare", "86": "Putumayo"}
MESES_LARGOS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"]


def _fecha_ms(ms):
    return datetime.fromtimestamp(ms / 1000, TZ) if ms else None


def _ya_paso(descripcion, hoy):
    """True si el texto solo nombra días ya pasados ('… del día 29 de Noviembre del 2026'): el cierre programado terminó."""
    fechas = []
    for d, m, a in re.findall(r"(\d{1,2}) de ([a-záéíóú]+) (?:de |del )?(20\d{2})", descripcion or "", re.I):
        mes = norm(m).lower()
        if mes in MESES_LARGOS:
            try:
                fechas.append(datetime(int(a), MESES_LARGOS.index(mes) + 1, int(d)).date())
            except ValueError:
                pass
    return bool(fechas) and max(fechas) < hoy


def eventos_invias_vivo():
    import urllib.parse
    import urllib.request

    def cargar():
        params = urllib.parse.urlencode({
            "where": "estado='0' AND tipo NOT IN (6,7,19) AND (tipo_evento IS NULL OR tipo_evento NOT IN (25,26))",
            "outFields": "objectid,nom_via,sitio,descripcion,rut_alterna,tipo,tipo_evento,departamento,km,fech_inicial,editdate,fech_apertura",
            "returnGeometry": "true", "outSR": "4326", "resultRecordCount": "2000", "f": "json"})
        req = urllib.request.Request(f"{INVIAS_URL}?{params}", headers={"User-Agent": "valeri-novedades-viales/1.0"})
        datos = json.loads(urllib.request.urlopen(req, timeout=20).read().decode("utf-8"))
        if "features" not in datos:
            raise RuntimeError("respuesta INVIAS sin features")
        hoy = ahora().date()
        limite = ahora() - timedelta(days=DIAS_RECIENTES)
        eventos, ultima = [], None
        for ft in datos["features"]:
            a, g = ft.get("attributes") or {}, ft.get("geometry") or {}
            if g.get("x") is None or not (-80 < g["x"] < -66 and -5 < g["y"] < 14):  # fuera de Colombia o sin punto
                continue
            inicio, editado = _fecha_ms(a.get("fech_inicial")), _fecha_ms(a.get("editdate"))
            if editado and (ultima is None or editado > ultima):
                ultima = editado
            # Novedad RECIENTE: iniciada o actualizada por INVÍAS en los últimos DIAS_RECIENTES días.
            if not ((inicio and inicio >= limite) or (editado and editado >= limite)):
                continue
            descripcion = re.sub(r"[\s\u200b]+", " ", str(a.get("descripcion") or "")).strip()
            nombre_tipo = TIPOS_767.get(a.get("tipo"), "Novedad")
            tipo, crit = CATEGORIAS_INVIAS.get(norm(nombre_tipo), ("INFORMATIVO", "INFORMATIVA"))
            causa_cod = int(a["tipo_evento"]) if a.get("tipo_evento") is not None else None
            if tipo == "CIERRE_PROGRAMADO" and _ya_paso(descripcion, hoy):
                continue
            if crit not in ("CRITICA",) and causa_cod in CRITICIDAD_CAUSA:
                crit = CRITICIDAD_CAUSA[causa_cod]
            causa = CAUSAS_767.get(causa_cod)
            if causa_cod == 1:
                tipo = "ACCIDENTE"
            alterna = re.sub(r"[\s\u200b]+", " ", str(a.get("rut_alterna") or "")).strip()
            km = str(a.get("km") or "").strip()
            eventos.append({
                "id": f"INVIAS:{a.get('objectid')}", "fuente": "INVIAS", "tipo": tipo, "criticidad": crit,
                "titulo": nombre_tipo + (f" por {causa}" if causa else ""),
                "descripcion": descripcion,
                "via": re.sub(r"[\s\u200b]+", " ", str(a.get("nom_via") or "")).strip(),
                "sector": (km if re.search(r"\d", km) and "COORDEN" not in norm(km) else str(a.get("sitio") or "").strip()) or None,
                "_viejo": bool(inicio and inicio < limite),
                "departamento": DEPTOS_767.get(str(a.get("departamento") or "").strip(), ""),
                "lat": float(g["y"]), "lon": float(g["x"]),
                "desde": fecha_corta(inicio.date().isoformat(), inicio.strftime("%H:%M")) if inicio else None,
                "actualizado": fecha_corta(editado.date().isoformat(), editado.strftime("%H:%M")) if editado and (not inicio or editado.date() != inicio.date()) else None,
                "_orden": (editado or inicio).timestamp(),
                "ruta_alterna_fuente": alterna if alterna and norm(alterna) not in {"NO HAY RUTA ALTERNA", "NO", "N A", "NINGUNA", "NO APLICA"} else None,
                "confianza": 100,
            })
        return {"eventos": eventos, "actualizado": (ultima or ahora()).isoformat(timespec="minutes"), "en_vivo": True}
    return en_cache("invias_vivo", 120, cargar)


ARCGIS_INVIAS = "https://hermes2.invias.gov.co/server/rest/services"
DIAS_SITIOS = int(os.environ.get("DIAS_SITIOS", "60"))
AMENAZAS = {"DESLIZAMIENTO": "deslizamiento", "SOCAVACION": "socavación", "NOVEDAD EN PUENTE": "novedad en puente",
            "CAIDA DE ROCAS": "caída de rocas", "HUNDIMIENTO": "hundimiento de la banca", "FLUJO": "flujo de lodo"}


def _consulta_arcgis(url, **params):
    import urllib.parse
    import urllib.request
    params.setdefault("f", "json")
    req = urllib.request.Request(f"{url}/query?{urllib.parse.urlencode(params)}", headers={"User-Agent": "valeri-novedades-viales/1.0"})
    datos = json.loads(urllib.request.urlopen(req, timeout=20).read().decode("utf-8"))
    if "features" not in datos:
        raise RuntimeError("respuesta sin features")
    return datos["features"]


def eventos_sitios_criticos():
    """INVÍAS, sitios críticos (taludes, puentes, banca) reportados por las territoriales en los últimos DIAS_SITIOS días."""
    def cargar():
        desde = (ahora() - timedelta(days=DIAS_SITIOS)).strftime("%Y-%m-%d")
        filas = _consulta_arcgis(
            f"{ARCGIS_INVIAS}/Emergencias/Sitios_Criticos_Consulta/FeatureServer/0",
            where=f"fecha_sitio_critio >= DATE '{desde}' AND (estado_actual IS NULL OR estado_actual NOT IN ('Sitio atendido'))",
            outFields="objectid,fecha_sitio_critio,estado_actual,tipo_amenaza,cierre_total,paso_restringido,sitio,tramo,condicion_amv",
            returnGeometry="true", outSR="4326", resultRecordCount="500")
        eventos = []
        for ft in filas:
            a, g = ft.get("attributes") or {}, ft.get("geometry") or {}
            sitio = str(a.get("sitio") or "").strip()
            if g.get("x") is None or norm(sitio) in {"PRUEBA", "TEST"}:
                continue
            cierre = norm(a.get("cierre_total")) in {"SI"}
            restringido = norm(a.get("paso_restringido")) in {"SI"}
            amenaza = AMENAZAS.get(norm(a.get("tipo_amenaza")), str(a.get("tipo_amenaza") or "daño en la vía").strip().lower())
            fecha = _fecha_ms(a.get("fecha_sitio_critio"))
            tramo = re.split(r"\s*/\s*", str(a.get("tramo") or ""))[0].strip()
            eventos.append({
                "id": f"SITIO:{a.get('objectid')}", "fuente": "INVIAS_SITIOS",
                "tipo": "CIERRE_TOTAL" if cierre else "CIERRE_PARCIAL" if restringido else "PELIGRO",
                "criticidad": "CRITICA" if cierre else "ALTA" if restringido or "INMEDIATA" in norm(a.get("condicion_amv")) else "MEDIA",
                "titulo": ("Cierre total" if cierre else "Paso restringido" if restringido else "Sitio crítico") + f" por {amenaza}",
                "descripcion": " · ".join(x for x in (sitio, str(a.get("condicion_amv") or "").strip(), str(a.get("estado_actual") or "").strip()) if x),
                "via": tramo, "sector": sitio or None, "departamento": "",
                "lat": float(g["y"]), "lon": float(g["x"]),
                "desde": fecha_corta(fecha.date().isoformat()) if fecha else None, "actualizado": None,
                "_orden": fecha.timestamp() if fecha else 0, "ruta_alterna_fuente": None, "confianza": 90,
            })
        return {"eventos": eventos, "actualizado": ahora().isoformat(timespec="minutes")}
    return en_cache("sitios", 600, cargar)


IDEAM_GIS = os.environ.get("IDEAM_GIS", "https://visualizador.ideam.gov.co/gisserver/rest/services")
NIVEL_IDEAM = {1: "amarilla", 2: "naranja", 3: "roja"}


def _centro_municipio(divipola):
    m = next((x for x in catalogos()["municipios"] if x["divipola"] == str(divipola).zfill(5)), None)
    return (m["lat"], m["lon"], m) if m else (None, None, None)


def eventos_ideam_deslizamiento():
    """IDEAM en vivo: municipios con alerta por deslizamiento (índice IDD; 2 = naranja, 3 = roja)."""
    def cargar():
        filas = _consulta_arcgis(f"{IDEAM_GIS}/StoryMaps_IDA/Alertas__IDD/MapServer/1", where="PROBABILID >= 2",
                                 outFields="COD_DANE,MUNICIPIO,DEPARTAMEN,PROBABILID", returnGeometry="false", resultRecordCount="2000")
        eventos = []
        for ft in filas:
            a = ft.get("attributes") or {}
            lat, lon, m = _centro_municipio(a.get("COD_DANE"))
            if lat is None:
                continue
            nivel = NIVEL_IDEAM.get(int(a.get("PROBABILID") or 0), "naranja")
            eventos.append({
                "id": f"IDEAM:D:{a.get('COD_DANE')}", "fuente": "IDEAM", "tipo": "CLIMA",
                "criticidad": "ALTA" if nivel == "roja" else "MEDIA",
                "titulo": f"Alerta {nivel} por deslizamientos", "descripcion": "Lluvias con probabilidad de deslizamientos.",
                "via": "", "sector": None, "departamento": titulo(m["departamento"]), "municipio": titulo(m["municipio"]),
                "divipola": m["divipola"], "lat": lat, "lon": lon,
                "desde": None, "actualizado": None, "_orden": 0, "ruta_alterna_fuente": None, "confianza": 80,
            })
        return {"eventos": eventos, "actualizado": None}
    return en_cache("ideam_desliz", 900, cargar)


def _dentro(lat, lon, anillos):
    """Punto dentro de un polígono (regla par-impar sobre todos los anillos)."""
    dentro = False
    for anillo in anillos:
        for i in range(len(anillo) - 1):
            (x1, y1), (x2, y2) = anillo[i], anillo[i + 1]
            if (y1 > lat) != (y2 > lat) and lon < (x2 - x1) * (lat - y1) / ((y2 - y1) or 1e-12) + x1:
                dentro = not dentro
    return dentro


def zonas_hidrologicas():
    """IDEAM en vivo: subzonas hidrográficas con alerta hidrológica vigente (crecientes, inundaciones)."""
    def cargar():
        filas = _consulta_arcgis(f"{IDEAM_GIS}/StoryMaps_IDA/Alertas_Hidrologicas/MapServer/2", where="1=1",
                                 outFields="NOMSZH,NIVEL_A,ALERTA,DEP,DEP_1,DEP_2", returnGeometry="true", outSR="4326",
                                 maxAllowableOffset="0.02", resultRecordCount="1000")
        zonas = []
        for ft in filas:
            a, g = ft.get("attributes") or {}, ft.get("geometry") or {}
            anillos = g.get("rings") or []
            if not anillos:
                continue
            xs = [p[0] for r in anillos for p in r]
            ys = [p[1] for r in anillos for p in r]
            nivel = str(a.get("NIVEL_A") or "").replace("ALERTA", "").strip().lower() or "amarilla"
            deps = [titulo(x) for x in dict.fromkeys((a.get("DEP"), a.get("DEP_1"), a.get("DEP_2"))) if str(x or "").strip()]
            zonas.append({"nombre": str(a.get("NOMSZH") or "").strip(), "nivel": nivel, "departamentos": deps,
                          "caja": (min(ys), max(ys), min(xs), max(xs)), "anillos": anillos})
        return zonas
    return en_cache("ideam_hidro", 900, cargar)


def alertas_hidrologicas_en(puntos):
    """Zonas con alerta hidrológica que tocan alguno de los puntos dados."""
    salida = []
    for z in zonas_hidrologicas():
        s, n, w, e = z["caja"]
        if any(s <= la <= n and w <= lo <= e and _dentro(la, lo, z["anillos"]) for la, lo in puntos):
            salida.append(z)
    return salida


CONTROLT_URL = os.environ.get("CONTROLT_URL", "https://risk-api.controlt.io")
HORAS_CONTROLT = int(os.environ.get("HORAS_CONTROLT", "48"))
CONTROLT_TIPOS = {}  # id del tipo de incidente -> (nombre, categoría)


def eventos_controlt():
    """Mapa colaborativo de conductores de carga (reportes activos de las últimas HORAS_CONTROLT horas)."""
    import urllib.parse
    import urllib.request

    def pedir(ruta, **params):
        url = f"{CONTROLT_URL}{ruta}" + (f"?{urllib.parse.urlencode(params)}" if params else "")
        req = urllib.request.Request(url, headers={"User-Agent": "valeri-novedades-viales/1.0", "Accept": "application/json",
                                                   "Origin": "https://risk.controlt.io", "Referer": "https://risk.controlt.io/"})
        return json.loads(urllib.request.urlopen(req, timeout=15).read().decode("utf-8"))

    def cargar():
        if not CONTROLT_TIPOS:
            for cat in pedir("/MapRisk/getIncident"):
                for t in cat.get("incidentTypes") or []:
                    CONTROLT_TIPOS[t["id"]] = (t.get("name") or "Novedad", cat.get("name") or "")
        datos = pedir("/MapRisk/getAllReportsByBounds", idStatus=1, South=-4.3, North=13.5, East=-66.8, West=-79.1)
        limite = ahora() - timedelta(hours=HORAS_CONTROLT)
        eventos = []
        for r in datos if isinstance(datos, list) else datos.get("data", []):
            try:
                inicio = datetime.fromisoformat(str(r.get("incidentStartDate") or r.get("createdAt")).replace("Z", "+00:00")).astimezone(TZ)
            except ValueError:
                continue
            fin = r.get("incidentEndDate")
            if inicio < limite or (fin and datetime.fromisoformat(str(fin).replace("Z", "+00:00")) < datetime.now(timezone.utc)):
                continue
            if r.get("latitude") is None or str(r.get("status") or "").upper() in {"REJECTED", "FINALIZED"}:
                continue
            nombre, categoria = CONTROLT_TIPOS.get(r.get("incidentTypeId"), (r.get("incidentTypeName") or "Novedad", r.get("categoryName") or ""))
            cat = norm(categoria)
            n = norm(nombre)
            if "ACCIDENTE" in n:
                tipo, crit = "ACCIDENTE", "ALTA"
            elif cat in {"SEGURIDAD", "ORDENPUBLICO"} or "BLOQUEO" in n or "CERRAD" in n:
                tipo, crit = "PELIGRO" if cat in {"SEGURIDAD", "ORDENPUBLICO"} else "CIERRE_TOTAL", "ALTA"
            elif cat == "CLIMA":
                tipo, crit = "CLIMA", "MEDIA"
            else:
                tipo, crit = "CONGESTION" if "CONGEST" in n else "PELIGRO", "MEDIA"
            comentario = re.sub(r"\s+", " ", str(r.get("comments") or "")).strip()
            partes = [re.sub(r"^\d{3,6}\s*", "", x.strip()).strip() for x in str(r.get("address") or "").split(",")]
            partes = [x for x in partes if x and norm(x) not in {"COLOMBIA", "D C", "DC"} and not re.fullmatch(r"[\d\s]+", x)]
            lugar = partes[-1] if partes else ""
            eventos.append({
                "id": f"CT:{r.get('id')}", "fuente": "COLABORATIVA", "tipo": tipo, "criticidad": crit,
                "titulo": nombre[:1].upper() + nombre[1:].lower().replace(" / ", " o "), "descripcion": comentario,
                "via": lugar, "sector": None, "departamento": "",
                "lat": float(r["latitude"]), "lon": float(r["longitude"]),
                "desde": (("programado para el " if inicio > ahora() else "") + fecha_corta(inicio.date().isoformat())
                          if inicio > ahora() else fecha_corta(inicio.date().isoformat(), inicio.strftime("%H:%M"))),
                "actualizado": None,
                "_orden": inicio.timestamp(), "ruta_alterna_fuente": None, "confianza": 60,
            })
        return {"eventos": eventos, "actualizado": ahora().isoformat(timespec="minutes")}
    return en_cache("controlt", 120, cargar)


FUENTES_EXTRA = [("INVIAS_SITIOS", eventos_sitios_criticos), ("IDEAM_DESLIZAMIENTO", eventos_ideam_deslizamiento),
                 ("COLABORATIVA", eventos_controlt)]


def eventos_invias_s3():
    def cargar():
        clave = f"{INVIAS_PREFIJO}/tabla=incidente/incidente.json"
        meta = S3.head_object(Bucket=FUENTES_BUCKET, Key=clave)
        filas = leer_json_s3(FUENTES_BUCKET, clave)
        eventos = []
        for f in filas:
            if str(f.get("estado") or "").strip().upper() != "ACTIVO":
                continue
            cat = norm(f.get("categoria"))
            if not cat or cat in {"INACTIVO", "0"} or f.get("latitud") is None:
                continue
            tipo, crit = CATEGORIAS_INVIAS.get(cat, ("INFORMATIVO", "INFORMATIVA"))
            fecha = f.get("fecha") if str(f.get("fecha") or "") >= "2015" else None
            # Solo novedades RECIENTES: iniciadas en los últimos DIAS_RECIENTES días o actualizadas por INVÍAS
            # en los últimos DIAS_ACTUALIZADA días. Los avisos viejos que la fuente deja "activos" no se muestran.
            hoy = ahora().date().isoformat()
            desde_inicio = (ahora().date() - timedelta(days=DIAS_RECIENTES)).isoformat()
            desde_act = (ahora().date() - timedelta(days=DIAS_ACTUALIZADA)).isoformat()
            act = str(f.get("fecha_actualizacion") or "")[:10]
            # Las restricciones de carga son reglas permanentes (no novedades): no se filtran por fecha.
            if tipo != "RESTRICCION_CARGA" and not ((fecha and desde_inicio <= fecha <= hoy) or (act and desde_act <= act <= hoy)):
                continue
            alterna = str(f.get("ruta_alterna") or "").strip()
            eventos.append({
                "id": f"INVIAS:{f.get('id')}", "fuente": "INVIAS", "tipo": tipo, "criticidad": crit,
                "titulo": str(f.get("categoria") or "").strip(), "descripcion": re.sub(r"\s+", " ", str(f.get("descripcion") or "")).strip(),
                "via": f.get("via"), "sector": f.get("sector"), "departamento": titulo(f.get("departamento")),
                "lat": float(f["latitud"]), "lon": float(f["longitud"]),
                "desde": fecha_corta(fecha, f.get("hora")) if fecha else None,
                "actualizado": fecha_corta(act) if act and act != fecha else None,
                "ruta_alterna_fuente": alterna if alterna and norm(alterna) not in {"NO HAY RUTA ALTERNA", "NO", "N A", "NINGUNA"} else None,
                "confianza": 100,
            })
        return {"eventos": eventos, "actualizado": meta["LastModified"].astimezone(TZ).isoformat(timespec="minutes")}
    return en_cache("invias", 300, cargar)


def eventos_invias():
    """INVÍAS en vivo; si el servicio no responde, la copia de S3 (ingesta de cada 10 min)."""
    try:
        return eventos_invias_vivo()
    except Exception as exc:
        logger.warning(json.dumps({"fuente": "INVIAS_VIVO", "error": type(exc).__name__}))
        return eventos_invias_s3()


def restricciones_carga():
    def cargar():
        base = f"{INVIAS_PREFIJO}/tabla="
        filas = leer_json_s3(FUENTES_BUCKET, f"{base}restriccioncarga/restriccioncarga.json")
        geo = leer_json_s3(FUENTES_BUCKET, f"{base}restriccioncarga_geometria/restriccioncarga_geometria.json")
        puntos = {}
        for g in geo:
            puntos.setdefault(g["id_evento"], []).append((g["latitud"], g["longitud"]))
        salida = []
        for f in filas:
            if str(f.get("estado_original") or "").strip() != "1":
                continue
            pts = puntos.get(f.get("id_evento")) or []
            if not pts:
                continue
            # La fuente deja activas restricciones de fechas pasadas ("Domingo 29 de agosto de 2021"): se descartan.
            anios = [int(a) for a in re.findall(r"\b(20\d{2})\b", f"{f.get('detalle') or ''} {f.get('descripcion') or ''}")]
            if anios and max(anios) < ahora().year:
                continue
            salida.append({
                "id": f"INVIAS:R:{f.get('id_evento')}", "fuente": "INVIAS", "tipo": "RESTRICCION_CARGA", "criticidad": "MEDIA",
                "titulo": "Restricción de carga", "descripcion": re.sub(r"\s+", " ", str(f.get("detalle") or f.get("descripcion") or "")).strip()[:300],
                "capacidad_min_ton": f.get("capacidad_min_ton"), "sentido": f.get("sentido"),
                "desde": " ".join(x for x in (f.get("fecha_inicio"), f.get("hora_inicio")) if x) or None,
                "hasta": " ".join(x for x in (f.get("fecha_fin"), f.get("hora_fin")) if x) or None,
                "puntos": pts[:: max(1, len(pts) // 60)],
            })
        return salida
    return en_cache("restricciones", 900, cargar)


def eventos_waze():
    def cargar():
        limite = ahora() - timedelta(hours=WAZE_HORAS)
        eventos, ultimo = [], None
        for dia in {limite.date(), ahora().date()}:
            pref = f"{WAZE_PREFIJO}/year={dia.year}/month={dia.month:02d}/day={dia.day:02d}/"
            for pg in S3.get_paginator("list_objects_v2").paginate(Bucket=FUENTES_BUCKET, Prefix=pref):
                for o in pg.get("Contents", []):
                    if o["LastModified"].astimezone(TZ) < limite:
                        continue
                    ultimo = max(ultimo or o["LastModified"], o["LastModified"])
                    for f in leer_json_s3(FUENTES_BUCKET, o["Key"]):
                        cat = norm(f.get("categoria"))
                        if cat not in WAZE_CATEGORIAS_UTILES or f.get("latitud") is None:
                            continue
                        if (f.get("confiabilidad") or 0) < 5 and (f.get("confirmaciones") or 0) < 2 and cat not in {"CIERRE VIAL", "ACCIDENTE GRAVE"}:
                            continue
                        eventos.append({
                            "id": f"WAZE:{f.get('id')}", "fuente": "WAZE", "tipo": "ACCIDENTE" if "ACCIDENTE" in cat else
                            "CIERRE_TOTAL" if cat == "CIERRE VIAL" else "CLIMA" if cat in {"INUNDACION", "LLUVIA FUERTE", "NIEBLA"} else "PELIGRO",
                            "criticidad": IMPACTO_WAZE.get(norm(f.get("impacto")), "MEDIA"),
                            "titulo": titulo(f.get("categoria")), "descripcion": f.get("detalle") or "",
                            "via": f.get("via"), "sector": None, "departamento": titulo(f.get("departamento")),
                            "lat": float(f["latitud"]), "lon": float(f["longitud"]),
                            "desde": f"{f.get('fecha')} {str(f.get('hora') or '')[:5]}", "ruta_alterna_fuente": None,
                            "confianza": min(100, 10 * int(f.get("confiabilidad") or 0)),
                        })
        return {"eventos": eventos, "actualizado": ultimo.astimezone(TZ).isoformat(timespec="minutes") if ultimo else None}
    try:
        return en_cache("waze", 300, cargar)
    except Exception as exc:  # la fuente puede estar vacía o fallar: no tumba la respuesta
        logger.warning(json.dumps({"fuente": "WAZE", "error": type(exc).__name__}))
        return {"eventos": [], "actualizado": None, "error": True}


def fuentes_y_eventos():
    advertencias, fuentes, eventos = [], [], []
    try:
        inv = eventos_invias()
        eventos += inv["eventos"]
        fuentes.append({"fuente": "INVIAS", "actualizado_en": inv["actualizado"], "estado": "OK"})
    except Exception as exc:
        logger.error(json.dumps({"fuente": "INVIAS", "error": type(exc).__name__}))
        fuentes.append({"fuente": "INVIAS", "actualizado_en": None, "estado": "ERROR"})
        pass
    wz = eventos_waze()
    eventos += wz["eventos"]
    fuentes.append({"fuente": "WAZE", "actualizado_en": wz["actualizado"], "estado": "OK" if wz["actualizado"] else "SIN_DATOS"})
    for nombre, carga in FUENTES_EXTRA:  # fuentes adicionales: si una falla o no trae datos, no se dice nada
        try:
            r = carga()
            eventos += r["eventos"]
            fuentes.append({"fuente": nombre, "actualizado_en": r.get("actualizado"), "estado": "OK"})
        except Exception as exc:
            logger.warning(json.dumps({"fuente": nombre, "error": type(exc).__name__}))
            fuentes.append({"fuente": nombre, "actualizado_en": None, "estado": "ERROR"})
    # Las advertencias de fuentes son internas: no se muestran al usuario.
    return fuentes, eventos, []


# ── armado de respuestas ────────────────────────────────────────────────────
def sobre(consulta, fuentes=None, datos=None, advertencias=None, error=None, **extra):
    r = {"ok": error is None, "version": VERSION, "generado_en": ahora().isoformat(timespec="minutes"), "consulta": consulta,
         "fuentes": fuentes or [], "total": len(datos or []), "datos": datos or [], "advertencias": advertencias or [], "error": error}
    r.update(extra)
    return r


def hora_corte(fuentes):
    horas = [f["actualizado_en"] for f in fuentes if f.get("actualizado_en")]
    if not horas:
        return None
    h = datetime.fromisoformat(max(horas))
    return h.strftime("%I:%M %p").lstrip("0").replace("AM", "a. m.").replace("PM", "p. m.")


def publico(ev):
    """Evento sin campos internos, listo para el agente. La ruta alterna de la fuente solo viaja en cierres totales
    (regla de negocio: no dar novedades ni sugerencias de vías alternas)."""
    fuera = {"puntos", "lat", "lon", "_d", "_orden", "_viejo"} | ({"ruta_alterna_fuente"} if ev.get("tipo") != "CIERRE_TOTAL" else set())
    d = {k: v for k, v in ev.items() if k not in fuera and v not in (None, "")}
    if d.get("descripcion"):  # el agente solo ve el resumen: así no reescribe el texto largo de la fuente
        d["descripcion"] = resumen_texto(d["descripcion"])
    return d


def texto_lugar(ev):
    via, sector = str(ev.get("via") or "").strip(), str(ev.get("sector") or "").strip()
    if not sector or norm(sector) in {"SIN REFERENCIA", "NA", "N A"} or norm(sector) == norm(via) or norm(sector) in norm(via):
        return via
    return " – ".join(x for x in (via, sector) if x)


def resumen_restriccion(ev):
    """Una línea corta para una restricción de carga: vía, tonelaje y horario si la descripción los trae."""
    d = ev.get("descripcion") or ""
    ton = re.search(r"(\d+(?:[.,]\d+)?)\s*tonelad", d, re.I)
    horas = re.search(r"(\d{1,2}:\d{2})\s*(?:a|hasta)\s*(?:las\s*)?(\d{1,2}:\d{2})", d, re.I)
    partes = [f"vehículos de {ton.group(1).replace('.', ',')} t o más"] if ton else []
    if horas:
        cuando = "domingos " if re.search(r"domingo", d, re.I) else ""
        partes.append(f"{cuando}{horas.group(1)}–{horas.group(2)}" + (" (salvo puentes festivos)" if re.search(r"puente festivo", d, re.I) else ""))
    via = texto_lugar(ev) or "vía del corredor"
    return f"• {via}" + (f": {', '.join(partes)}" if partes else (f": {d[:120]}" if d else ""))


def regla_carga(ev):
    """Extrae la regla de una restricción de carga: (toneladas, días, horario, salvo festivos)."""
    d = ev.get("descripcion") or ""
    ton = re.search(r"(\d+(?:[.,]\d+)?)\s*tonelad", d, re.I)
    horas = re.search(r"(\d{1,2}:\d{2})\s*(?:a|hasta)\s*(?:las\s*)?(\d{1,2}:\d{2})", d, re.I)
    texto = norm(d)
    dias = [x for x in DIAS_SEMANA if re.search(rf"\b{norm(x)}", texto)]
    return (ton.group(1).replace(".", ",") if ton else None,
            tuple(x for x in DIAS_SEMANA if x in dias) or None,
            f"{horas.group(1)}–{horas.group(2)}" if horas else None,
            bool(re.search(r"puente festivo|festivo", d, re.I)))


def lineas_reglas_carga(restricciones):
    """Agrupa restricciones con la misma regla y dice si aplican HOY. Devuelve (líneas, aplica_hoy)."""
    hoy = DIAS_SEMANA[ahora().weekday()]
    grupos = {}
    for r in restricciones:
        grupos.setdefault(regla_carga(r), []).append(texto_lugar(r) or "")
    lineas, aplica = [], False
    nombrados = {k: [t for t in dict.fromkeys(v) if t] for k, v in grupos.items()}
    if any(nombrados.values()):
        nombrados = {k: v for k, v in nombrados.items() if v}  # sin tramo nombrado no aportan al conductor
    for (ton, dias, horario, festivos), tramos in sorted(nombrados.items(), key=lambda x: -len(x[1])):
        if not tramos and not dias:  # sin tramo ni día no le dice nada útil al conductor
            continue
        quien = f"Vehículos de {ton} t o más" if ton else "Vehículos de carga"
        cuando = (" y ".join(f"{d}s" for d in dias) if dias else "") + (f" {horario}" if horario else "")
        hoy_txt = ""
        if dias:
            if hoy in dias:
                aplica = True
                hoy_txt = " — ⚠️ *aplica hoy*"
            else:
                hoy_txt = f" — hoy ({hoy}) no aplica"
        donde = (f", en {len(tramos)} tramo{'s' if len(tramos) != 1 else ''} ({', '.join(tramos[:3])}{'…' if len(tramos) > 3 else ''})" if tramos else "")
        lineas.append(f"• {quien}: {cuando.strip() or 'restricción vigente'}" + (" (salvo puentes festivos)" if festivos else "") + f"{donde}{hoy_txt}")
    return lineas[:4], aplica


def linea_evento(ev, con_lugar=True):
    lugar = texto_lugar(ev)
    partes = [f'{ICONO.get(ev["criticidad"], "•")} *{ev.get("titulo") or "Novedad"}*' + (f" · {lugar}" if con_lugar and lugar else "")]
    if ev.get("descripcion"):
        partes.append(resumen_texto(ev["descripcion"]))
    extra = []
    if ev.get("desde"):
        extra.append(ev["desde"] if ev["desde"].startswith("programado") else f'desde {ev["desde"]}')
    if ev.get("actualizado"):
        extra.append(f'actualizado {ev["actualizado"]}')
    if extra:
        partes.append("_" + " · ".join(extra).capitalize() + "_")
    if ev.get("ruta_alterna_fuente") and ev["tipo"] == "CIERRE_TOTAL":
        partes.append(f'↪️ Ruta alterna: {ev["ruta_alterna_fuente"]}')
    return "\n".join(partes)


def horas_texto(horas):
    h = int(horas or 0)
    m = int(round(((horas or 0) - h) * 60))
    return f"{h} h {m:02d} min" if m else f"{h} h"


def encabezado_hoy():
    n = ahora()
    return f"{DIAS_SEMANA[n.weekday()]} {n.day} {MESES_CORTOS[n.month - 1]}, {hora_12(n.strftime('%H:%M'))}"


def herramienta_corredor(origen, destino):
    consulta = {"origen": origen, "destino": destino}
    if not origen or not destino:
        return sobre(consulta, error={"codigo": "PARAMETRO_INVALIDO", "mensaje": "Falta el origen o el destino.", "sugerencias": []})
    corredor, err = resolver_corredor(origen, destino)
    if err:
        return sobre(consulta, error=err)
    nodos = corredor["nodos"]
    fuentes, eventos, advertencias = fuentes_y_eventos()
    en_ruta = []
    extremos = [(nodos[0]["lat"], nodos[0]["lon"]), (nodos[-1]["lat"], nodos[-1]["lon"])]
    intermedios = [norm(n["municipio"]) for n in nodos[1:-1] if len(norm(n["municipio"])) >= 4]
    divipolas_ruta = {n.get("divipola") for n in nodos}
    for ev in eventos:
        d, tramo, km = distancia_a_corredor((ev["lat"], ev["lon"]), nodos)
        if d > FRANJA_KM and ev.get("puntos"):  # alerta sobre un tramo de vía: basta con que un punto caiga en la franja
            d, tramo, km = min((distancia_a_corredor(p, nodos) for p in ev["puntos"]), key=lambda x: x[0])
        if ev.get("divipola") and ev["divipola"] in divipolas_ruta:  # alerta por municipio que la ruta atraviesa
            d = min(d, 0)
        if d > FRANJA_KM:
            continue
        # Dentro de las ciudades de origen y destino salen muchas vías hacia otros lados: solo cuentan si la vía
        # nombra otro municipio del corredor o si el evento está prácticamente sobre el trazado.
        if min(km_entre((ev["lat"], ev["lon"]), x) for x in extremos) <= RADIO_CIUDAD_KM:
            via_txt = norm(f'{ev.get("via") or ""} {ev.get("sector") or ""}')
            nombra = any(re.search(rf"\b{re.escape(n)}\b", via_txt) for n in intermedios)
            # Los sitios críticos dentro de la ciudad solo cuentan si su vía nombra otro municipio de la ruta
            # (ej.: "Bogotá - Guasca" no es parte de Bogotá → Cartagena aunque quede a 2 km del trazado).
            if (ev.get("fuente") == "INVIAS_SITIOS" and not nombra) or (d > 2 and not nombra):
                continue
        en_ruta.append(dict(ev, tramo=f'{titulo(nodos[tramo]["municipio"])} – {titulo(nodos[tramo + 1]["municipio"])}',
                            km_desde_origen=round(km), _d=d))
    restricciones = []
    for r in restricciones_carga():
        if any(distancia_a_corredor(p, nodos)[0] <= FRANJA_KM for p in r["puntos"]):
            restricciones.append(publico(r))
    # sin duplicados (mismo tipo a <1 km), orden por recorrido y luego por criticidad
    en_ruta.sort(key=lambda e: (ORDEN_CRITICIDAD[e["criticidad"]], e["km_desde_origen"]))
    unicos = []
    for e in en_ruta:
        if any(u["tipo"] == e["tipo"] and abs(u["km_desde_origen"] - e["km_desde_origen"]) < 1 for u in unicos):
            continue
        unicos.append(e)
    # Las alertas de clima (IDEAM) van agrupadas en una sección aparte: son por municipio, no un punto exacto.
    clima = [e for e in unicos if e.get("fuente") == "IDEAM"]
    unicos = [e for e in unicos if e.get("fuente") != "IDEAM"]
    # Las restricciones de carga (capa 0 con esa categoría + capa 3) son reglas: van agrupadas en una sección aparte.
    novedades = [e for e in unicos if e["tipo"] != "RESTRICCION_CARGA"]
    reglas = sorted([e for e in unicos if e["tipo"] == "RESTRICCION_CARGA"], key=lambda e: e["km_desde_origen"]) + restricciones
    lineas_carga, carga_hoy = lineas_reglas_carga(reglas)
    total = len(novedades)
    mostrados = sorted(novedades[:MAX_EVENTOS], key=lambda e: e["km_desde_origen"])
    via = [titulo(n["municipio"]) for n in nodos]
    info = {"origen": via[0], "destino": via[-1], "ruta_sicetac": corredor.get("ruta_sicetac"),
            "kilometros": round(corredor.get("kilometros") or 0), "horas": round(corredor.get("horas") or 0, 1),
            "municipios": via, "tipo": "ESTANDAR"}
    # Mensaje listo para WhatsApp (el agente solo agrega la recomendación al final)
    intermedios = via[1:-1]
    paso = (", ".join(intermedios[:4]) + (" y " + intermedios[4] if len(intermedios) > 4 else "")) if intermedios else ""
    cab = [f'🛣️ *{via[0]} → {via[-1]}*',
           (f"Por {paso} · " if paso else "") + f'{info["kilometros"]} km · ~{horas_texto(info["horas"])}',
           f"🕓 Consultado: {encabezado_hoy()}", ""]
    if mostrados:
        cab.append(f'*{total} novedad{"es" if total != 1 else ""} reciente{"s" if total != 1 else ""} en la ruta*'
                   + (f" (te muestro {len(mostrados)})" if total > len(mostrados) else ""))
        tramo_actual = None
        for e in mostrados:
            if e["tramo"] != tramo_actual:
                tramo_actual = e["tramo"]
                cab += ["", f"📍 *{tramo_actual}*"]
            cab.append(linea_evento(e, con_lugar=True))
    else:
        cab += [f"✅ *Sin novedades recientes en la ruta* (últimos {DIAS_RECIENTES} días).",
                "Esto no garantiza que la vía esté libre: las fuentes pueden tardar en reportar."]
    lineas_clima = lineas_alertas_clima(clima)
    try:  # crecientes e inundaciones: zonas hidrográficas en alerta que la ruta cruza
        muestra = []
        for i in range(len(nodos) - 1):
            a, b = nodos[i], nodos[i + 1]
            pasos = max(1, int(km_entre((a["lat"], a["lon"]), (b["lat"], b["lon"])) // 10))
            muestra += [(a["lat"] + (b["lat"] - a["lat"]) * k / pasos, a["lon"] + (b["lon"] - a["lon"]) * k / pasos) for k in range(pasos)]
        muestra.append((nodos[-1]["lat"], nodos[-1]["lon"]))
        for z in sorted(alertas_hidrologicas_en(muestra), key=lambda z: z["nivel"] != "roja")[:4]:
            lineas_clima.append(f"• Alerta {z['nivel']} por crecientes: {z['nombre']}")
    except Exception as exc:
        logger.warning(json.dumps({"fuente": "IDEAM_HIDROLOGICA", "error": type(exc).__name__}))
    if lineas_clima:
        cab += ["", "🌧️ *Alertas por lluvias en el corredor*"] + lineas_clima
    cab += ["", "🚚 *Restricción de carga en el corredor*"]
    cab += lineas_carga or ["• No hay restricciones registradas."]
    alternas = lineas_alternas(corredor)
    if alternas:
        cab += ["", "🔀 *Rutas alternas registradas*"] + alternas
    hoy = {"fecha": ahora().date().isoformat(), "dia_semana": DIAS_SEMANA[ahora().weekday()], "hora": ahora().strftime("%H:%M")}
    return sobre(consulta, fuentes, [publico(e) for e in mostrados], [], corredor=info, hoy=hoy,
                 total_en_ruta=total, restriccion_carga_aplica_hoy=carga_hoy, restricciones_carga=lineas_carga,
                 alertas_clima=lineas_clima, rutas_alternas=alternas, mensaje_whatsapp="\n".join(cab))


def lineas_alertas_clima(alertas):
    """Agrupa las alertas del IDEAM por nivel y nombra los municipios afectados."""
    grupos = {}
    for a in sorted(alertas, key=lambda x: x.get("km_desde_origen", 0)):
        grupos.setdefault(a["titulo"], []).append(a.get("municipio") or a.get("via") or "")
    salida = []
    for tit, lugares in sorted(grupos.items(), key=lambda x: "muy alta" not in x[0]):
        lugares = [x for x in dict.fromkeys(lugares) if x]
        salida.append(f"• {tit}" + (f": {', '.join(lugares[:6])}{'…' if len(lugares) > 6 else ''}" if lugares else ""))
    return salida


def lineas_alternas(corredor):
    """Rutas alternas de SICETAC para la misma pareja origen–destino (solo se nombran; no se buscan novedades en ellas)."""
    salida = []
    principal = {norm(n["municipio"]) for n in corredor.get("nodos") or []}
    for a in corredor.get("alternas") or []:
        por = [str(x).strip() for x in a.get("por") or [] if str(x).strip() and norm(x) not in {"NAN", "NONE", "NULL"}]
        km = round(a.get("kilometros") or 0)
        datos = f"{km} km · ~{horas_texto(a.get('horas') or 0)}" if km else ""
        if not por:  # SICETAC no trae el recorrido: se nombra igual, con distancia y tiempo
            if datos:
                salida.append(f"• Ruta alterna registrada · {datos}")
            continue
        if len(por) == 1 and re.search(r"\d", por[0]):  # texto libre, p. ej. "RUTA NACIONAL 50 - 45 -62"
            nombre = re.sub(r"\s*-\s*", " – ", por[0].strip().capitalize())
            salida.append(f"• {nombre}" + (f" · {datos}" if datos else ""))
            continue
        nuevos = [titulo(x) for x in por if norm(x) not in principal]
        if not nuevos:  # pasa por los mismos municipios que la principal: no es una alternativa real
            continue
        texto = ", ".join(nuevos[:5]) + (" y " + nuevos[5] if len(nuevos) > 5 else "")
        salida.append(f"• Por {texto}" + (f" · {datos}" if datos else ""))
    return salida[:4]


def herramienta_lugar(lugar):
    consulta = {"lugar": lugar}
    if not lugar:
        return sobre(consulta, error={"codigo": "PARAMETRO_INVALIDO", "mensaje": "Falta el lugar.", "sugerencias": []})
    fuentes, eventos, advertencias = fuentes_y_eventos()
    cands = candidatos_lugar(lugar)
    q = norm(lugar)
    if cands:
        m = cands[0]
        cerca = []
        for ev in eventos:
            d = km_entre((m["lat"], m["lon"]), (ev["lat"], ev["lon"]))
            if d <= RADIO_LUGAR_KM:
                cerca.append(dict(ev, km_del_centro=round(d)))
        nombre = f'{titulo(m["municipio"])} ({titulo(m["departamento"])})'
    else:  # vía o sector nombrado: "La Línea", "Ruta 45", "túnel de Oriente"
        cerca = [dict(ev) for ev in eventos if len(q) >= 4 and q in norm(" ".join(str(ev.get(k) or "") for k in ("via", "sector", "descripcion")))]
        nombre = titulo(lugar)
        if not cerca:
            return sobre(consulta, fuentes, [], advertencias, error={"codigo": "LUGAR_NO_ENCONTRADO",
                         "mensaje": f'"{lugar}" no coincide con un municipio y no hay novedades recientes (últimos {DIAS_RECIENTES} días) '
                                    f'que mencionen esa vía o sector. Esto no garantiza que la vía esté libre.', "sugerencias": []})
    cerca.sort(key=lambda e: (ORDEN_CRITICIDAD[e["criticidad"]], e.get("km_del_centro", 0)))
    clima = lineas_alertas_clima([e for e in cerca if e.get("fuente") == "IDEAM"])
    cerca = [e for e in cerca if e.get("fuente") != "IDEAM"]
    novedades = [e for e in cerca if e["tipo"] != "RESTRICCION_CARGA"]
    mostrados = novedades[:MAX_EVENTOS]
    carga, carga_hoy = lineas_reglas_carga([r for r in cerca if r["tipo"] == "RESTRICCION_CARGA"])
    lineas = [f"📍 *{nombre}*", f"🕓 Consultado: {encabezado_hoy()}", ""]
    if mostrados:
        lineas.append(f'*{len(novedades)} novedad{"es" if len(novedades) != 1 else ""} reciente{"s" if len(novedades) != 1 else ""}*'
                      + (f" (te muestro {len(mostrados)})" if len(novedades) > len(mostrados) else ""))
        for e in mostrados:
            lineas += ["", linea_evento(e)]
    else:
        lineas += [f"✅ *Sin novedades recientes en esa zona* (últimos {DIAS_RECIENTES} días).",
                   "Esto no garantiza que la vía esté libre: las fuentes pueden tardar en reportar."]
    if cands:
        try:
            clima += [f"• Alerta {z['nivel']} por crecientes: {z['nombre']}" for z in alertas_hidrologicas_en([(m["lat"], m["lon"])])]
        except Exception:
            pass
    if clima:
        lineas += ["", "🌧️ *Alertas por lluvias en la zona*"] + clima
    if carga:
        lineas += ["", "🚚 *Restricción de carga cercana*"] + carga
    hoy = {"fecha": ahora().date().isoformat(), "dia_semana": DIAS_SEMANA[ahora().weekday()], "hora": ahora().strftime("%H:%M")}
    return sobre(consulta, fuentes, [publico(e) for e in mostrados], [], lugar=nombre, hoy=hoy, alertas_clima=clima,
                 restriccion_carga_aplica_hoy=carga_hoy, restricciones_carga=carga, mensaje_whatsapp="\n".join(lineas))


def herramienta_colombia(departamento="", limite=20):
    """Las novedades recientes de la red nacional (o de un departamento), más graves y más nuevas primero."""
    limite = max(5, min(int(limite or 20), 25))
    consulta = {"departamento": departamento, "limite": limite}
    fuentes, eventos, advertencias = fuentes_y_eventos()
    eventos = [e for e in eventos if e.get("tipo") != "RESTRICCION_CARGA"]
    nombre = "Colombia"
    if departamento:
        q = norm(departamento)
        eventos = [e for e in eventos if q and (q in norm(e.get("departamento")) or norm(e.get("departamento")) in q)]
        nombre = titulo(departamento)
    clima = [e for e in eventos if e.get("fuente") == "IDEAM"]
    eventos = [e for e in eventos if e.get("fuente") != "IDEAM"]
    eventos.sort(key=lambda e: (ORDEN_CRITICIDAD[e["criticidad"]], -e.get("_orden", 0)))
    mostrados = eventos[:limite]
    lineas = [f"🇨🇴 *Novedades viales recientes · {nombre}*", f"🕓 Consultado: {encabezado_hoy()}", ""]
    if mostrados:
        lineas.append(f"*{len(eventos)} novedad{'es' if len(eventos) != 1 else ''}* en los últimos {DIAS_RECIENTES} días"
                      + (f" (te muestro {len(mostrados)})" if len(eventos) > len(mostrados) else ""))
        for e in mostrados:
            lugar = texto_lugar(e)
            desde, act = e.get("desde"), e.get("actualizado")
            cuando = " · ".join(x for x in ((desde if desde.startswith("programado") else f"desde {desde}") if desde else None,
                                            f"actualizado {act}" if act and (e.get("_viejo") or not desde) else None) if x)
            lineas += ["", f'{ICONO.get(e["criticidad"], "•")} *{e.get("titulo") or "Novedad"}*'
                       + (f" · {lugar}" if lugar else "") + (f" ({e['departamento']})" if e.get("departamento") else "")]
            if cuando:
                lineas.append(f"_{cuando.capitalize()}_")
    else:
        lineas.append(f"✅ *Sin novedades recientes reportadas* (últimos {DIAS_RECIENTES} días).")
    if clima:
        por_dep = {}
        for c in clima:
            por_dep.setdefault(c.get("departamento") or "Otros", set()).add(c.get("municipio") or c.get("via"))
        lineas += ["", f"🌧️ *Alertas por deslizamientos* ({len(clima)} municipios en alerta naranja o roja)"]
        for dep, munis in sorted(por_dep.items(), key=lambda x: -len(x[1]))[:8]:
            munis = sorted(x for x in munis if x)
            lineas.append(f"• {dep}: {', '.join(munis[:5])}{'…' if len(munis) > 5 else ''}")
    try:
        zonas = zonas_hidrologicas()
        if departamento:
            zonas = [z for z in zonas if any(norm(departamento) in norm(d) for d in z["departamentos"])]
        rojas_naranjas = [z for z in zonas if z["nivel"] in ("roja", "naranja")]
        if rojas_naranjas:
            lineas += ["", f"🌊 *Alertas por crecientes* ({len(rojas_naranjas)} zonas en alerta naranja o roja)"]
            for z in sorted(rojas_naranjas, key=lambda z: z["nivel"] != "roja")[:6]:
                lineas.append(f"• {z['nivel'].capitalize()}: {z['nombre']}" + (f" ({', '.join(z['departamentos'][:2])})" if z["departamentos"] else ""))
    except Exception as exc:
        logger.warning(json.dumps({"fuente": "IDEAM_HIDROLOGICA", "error": type(exc).__name__}))
    lineas += ["", "Para ver el detalle de tu ruta escribe el origen y el destino, por ejemplo: _de Bogotá a Medellín_."]
    return sobre(consulta, fuentes, [publico(e) for e in mostrados], [], total_reportadas=len(eventos),
                 alertas_clima_tramos=len(clima), mensaje_whatsapp="\n".join(lineas))


def herramienta_estado():
    fuentes, _, advertencias = fuentes_y_eventos()
    return sobre({}, fuentes, [], [], mensaje_whatsapp="Consulto varias fuentes oficiales y reportes de la vía en tiempo real.")


# ── entrada desde el Gateway ────────────────────────────────────────────────
def nombre_herramienta(event, context):
    try:
        custom = (context.client_context.custom or {}) if context and context.client_context else {}
        nombre = custom.get("bedrockAgentCoreToolName", "")
        if nombre:
            return nombre.split("___")[-1]
    except Exception:
        pass
    if event.get("origen") or event.get("destino"):
        return "novedades_corredor"
    if event.get("lugar"):
        return "novedades_lugar"
    if "departamento" in event or "limite" in event:
        return "novedades_colombia"
    return "estado_fuentes"


def lambda_handler(event, context):
    event = event if isinstance(event, dict) else {}
    herramienta = nombre_herramienta(event, context)
    inicio = time.time()
    try:
        if herramienta == "novedades_corredor":
            r = herramienta_corredor(str(event.get("origen") or "").strip()[:80], str(event.get("destino") or "").strip()[:80])
        elif herramienta == "novedades_lugar":
            r = herramienta_lugar(str(event.get("lugar") or "").strip()[:80])
        elif herramienta == "novedades_colombia":
            try:
                limite = int(event.get("limite") or 20)
            except (TypeError, ValueError):
                limite = 20
            r = herramienta_colombia(str(event.get("departamento") or "").strip()[:60], limite)
        else:
            r = herramienta_estado()
    except Exception as exc:
        logger.exception("fallo de herramienta")
        r = sobre({}, error={"codigo": "ERROR_INTERNO", "mensaje": "No fue posible consultar la información vial.", "sugerencias": []})
        r["detalle_tecnico"] = type(exc).__name__
    # registro sin datos personales: solo herramienta, resultado y duración
    logger.info(json.dumps({"herramienta": herramienta, "ok": r["ok"], "total": r["total"],
                            "codigo_error": (r.get("error") or {}).get("codigo"), "ms": int((time.time() - inicio) * 1000)}))
    return r
