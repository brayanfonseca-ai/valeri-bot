# Verificacion de las correcciones del backend contra la API real (Postgres).
$base = 'http://localhost:3000/api/v1'
$out = @()

function Call($method, $path, $body) {
  try {
    $p = @{ Uri = "$base$path"; Method = $method; UseBasicParsing = $true; TimeoutSec = 10; Headers = @{ 'X-Actor-Ref' = 'VERIFY-SCRIPT' } }
    if ($null -ne $body) { $p.Body = ($body | ConvertTo-Json -Compress); $p.ContentType = 'application/json' }
    $r = Invoke-WebRequest @p
    return "$($r.StatusCode) $($r.Content)"
  } catch {
    $code = $_.Exception.Response.StatusCode.value__
    return "$code $($_.ErrorDetails.Message)"
  }
}

$out += "HEALTH: " + (Call GET '/system/health/ready' $null)

$companies = (Invoke-WebRequest "$base/admin/companies" -UseBasicParsing).Content | ConvertFrom-Json
$tvigia = ($companies.data | Where-Object code -eq 'TVIGIA').id
$agents = (Invoke-WebRequest "$base/admin/agents" -UseBasicParsing).Content | ConvertFrom-Json
$valeri = $agents.data | Where-Object code -eq 'valeri'
$skill = $valeri.skills[0].id

# 1) Antes: 400 "property enabled should not exist". Ahora debe pasar la validacion.
$out += "1 SKILL-TOGGLE (enabled booleano): " + (Call PATCH "/admin/skills/$skill/company" @{ companyId = $tvigia; enabled = $true })

# 2) Antes: "false" en texto se evaluaba verdadero. Ahora 400.
$out += "2 AGENT-TOGGLE (enabled='false' texto): " + (Call PATCH "/admin/agents/$($valeri.id)/companies/$tvigia" @{ enabled = 'false' })

# 3) Antes: borraba la empresa y dejaba usuarios sin empresa. Ahora 400.
$out += "3 DELETE EMPRESA CON USUARIOS: " + (Call DELETE "/admin/companies/$tvigia" $null)

# 4) Politicas: ya no deben exponer passwordHash.
$pol = Call GET '/admin/access-policies' $null
$out += "4 POLICIES expone passwordHash: " + ($pol -match 'passwordHash')

# 5) Crear y borrar una empresa de prueba: auditoria con requestId real (no 'n/a').
$created = (Call POST '/admin/companies' @{ name = 'Empresa Verificacion'; code = 'VERIFTEST' })
$out += "5a CREATE: " + $created.Substring(0, [Math]::Min(80, $created.Length))
$newId = (($created -replace '^\d+ ', '') | ConvertFrom-Json).data.id
$out += "5b DELETE: " + (Call DELETE "/admin/companies/$newId" $null)

# 6) Codigo duplicado: 409 claro (no 500).
$out += "6 DUPLICADO: " + (Call POST '/admin/companies' @{ name = 'Otra'; code = 'TVIGIA' })

$out | Set-Content -Path "$env:TEMP\be-verify.txt" -Encoding UTF8
