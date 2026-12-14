# Moneo - F5-07b, caso 10: la clave de escritura de B2 NO puede listar, descargar ni borrar.
# Lo corre el autor desde el PC (PowerShell 5.1, solo ASCII). No se corre en el CI.
#
# Pide el keyID, la applicationKey (oculta) y el nombre del bucket. Intenta tres operaciones con esa
# clave y muestra SOLO el codigo HTTP de cada una:
#   listar: <codigo>      b2_list_file_names
#   descargar: <codigo>   b2_download_file_by_name (un archivo que no existe: con permiso daria 404, sin permiso 401/403)
#   borrar: <codigo>      b2_delete_file_version (con un fileId inventado)
# Termina con OK si los tres son 401 o 403, o con FALLA si no. No imprime ni guarda las claves.
$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$keyId = Read-Host "keyID"
$seguro = Read-Host "applicationKey" -AsSecureString
$bucket = Read-Host "Nombre del bucket"

$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($seguro)
try {
    $clave = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
    $basico = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($keyId + ":" + $clave))
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
    $clave = $null
}

# Devuelve el codigo HTTP y, si la respuesta fue 200, el cuerpo ya convertido desde JSON.
function Invoke-B2 {
    param([string]$Metodo, [string]$Url, [hashtable]$Cabeceras, [string]$Cuerpo)
    $argumentos = @{ Method = $Metodo; Uri = $Url; Headers = $Cabeceras; UseBasicParsing = $true }
    if ($Cuerpo) { $argumentos["Body"] = $Cuerpo; $argumentos["ContentType"] = "application/json" }
    try {
        $r = Invoke-WebRequest @argumentos
        $json = $null
        try { $json = $r.Content | ConvertFrom-Json } catch { }
        return @{ Codigo = [int]$r.StatusCode; Json = $json }
    } catch [System.Net.WebException] {
        $codigo = 0
        if ($_.Exception.Response) { $codigo = [int]$_.Exception.Response.StatusCode }
        return @{ Codigo = $codigo; Json = $null }
    }
}

$auth = Invoke-B2 -Metodo "GET" -Url "https://api.backblazeb2.com/b2api/v2/b2_authorize_account" -Cabeceras @{ Authorization = "Basic " + $basico }
$basico = $null
if ($auth.Codigo -ne 200 -or -not $auth.Json) {
    Write-Output ("autorizar: " + $auth.Codigo)
    Write-Output "FALLA"
    exit 1
}
$token = $auth.Json.authorizationToken
$api = $auth.Json.apiUrl
$descarga = $auth.Json.downloadUrl
$idBucket = $auth.Json.allowed.bucketId
if (-not $idBucket) { $idBucket = "sin-bucket" }
$cabeceras = @{ Authorization = $token }

$listar = Invoke-B2 -Metodo "POST" -Url ($api + "/b2api/v2/b2_list_file_names") -Cabeceras $cabeceras -Cuerpo ('{"bucketId":"' + $idBucket + '","maxFileCount":1}')
$bajar = Invoke-B2 -Metodo "GET" -Url ($descarga + "/file/" + $bucket + "/prueba-inexistente.tar.age") -Cabeceras $cabeceras
$borrar = Invoke-B2 -Metodo "POST" -Url ($api + "/b2api/v2/b2_delete_file_version") -Cabeceras $cabeceras -Cuerpo '{"fileName":"prueba-inexistente.tar.age","fileId":"4_z0000000000000000000000_f000000000000000_d00000000_m000000_c000_v0000000_t0000_u00000000000000"}'
$token = $null

Write-Output ("listar: " + $listar.Codigo)
Write-Output ("descargar: " + $bajar.Codigo)
Write-Output ("borrar: " + $borrar.Codigo)

$denegado = { param($c) $c -eq 401 -or $c -eq 403 }
if ((& $denegado $listar.Codigo) -and (& $denegado $bajar.Codigo) -and (& $denegado $borrar.Codigo)) {
    Write-Output "OK"
} else {
    Write-Output "FALLA"
    exit 1
}
