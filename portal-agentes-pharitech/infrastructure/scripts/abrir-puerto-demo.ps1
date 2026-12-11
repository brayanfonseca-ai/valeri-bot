# Abre el puerto 8090 SOLO para la red local (subred), perfiles Dominio y Privado.
# Ejecutar en PowerShell como Administrador:
#   powershell -ExecutionPolicy Bypass -File .\infrastructure\scripts\abrir-puerto-demo.ps1
# Para cerrarlo:  ... -File .\infrastructure\scripts\abrir-puerto-demo.ps1 -Cerrar
param([switch]$Cerrar)

$nombre = 'PhariTech Portal Demo (8090)'

if ($Cerrar) {
  Remove-NetFirewallRule -DisplayName $nombre -ErrorAction SilentlyContinue
  Write-Host "Regla '$nombre' eliminada. El portal ya no es accesible desde la red."
  return
}

Remove-NetFirewallRule -DisplayName $nombre -ErrorAction SilentlyContinue
New-NetFirewallRule -DisplayName $nombre `
  -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8090 `
  -RemoteAddress LocalSubnet -Profile Domain,Private | Out-Null

Write-Host "Listo: puerto 8090 abierto solo para equipos de tu misma red (Dominio/Privada)."
Get-NetFirewallRule -DisplayName $nombre | Format-Table DisplayName, Enabled, Profile, Action -AutoSize
