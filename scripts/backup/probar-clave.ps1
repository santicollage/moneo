# Moneo - F5-07b caso 10 y F5-07d3 caso 19: la clave de escritura de B2 NO puede listar, descargar ni borrar.
# Lo corre el autor desde el PC (PowerShell 5.1, solo ASCII). No se corre en el CI.
#
# Pide el keyID, la applicationKey (oculta), el nombre del bucket y, de un respaldo REAL, su nombre y su fileId.
# En este orden:
#   1. Autoriza y lee allowed.capabilities. Si NO es exactamente writeFiles, imprime las capacidades, dice FALLA y
#      termina sin intentar nada mas: con una clave equivocada, el intento de borrado seria real.
#      Si el campo no viene, dice NO CONCLUYE y termina.
#   2. Lista, descarga (el primer byte) e intenta borrar esa version.
#   3. De cada operacion imprime SOLO el estado HTTP y el code de B2.
#
# Resultado (codigo de salida):
#   OK            (0)  capacidades = writeFiles Y las tres operaciones dan 401 o 403 con code unauthorized
#   FALLA         (1)  capacidades distintas de writeFiles, o alguna operacion funciono (200, 206, 404 ...)
#   NO CONCLUYE   (2)  no se pudo autorizar, falta allowed.capabilities, un 400, un error de red o un 5xx, o un
#                      access_denied: en el borrado significa "lo freno el bloqueo del archivo (Object Lock)", no
#                      "la clave no puede borrar".
# No imprime ni guarda las claves.
#
# -UrlAutorizacion es solo para probar el script contra un servidor falso: solo admite http://127.0.0.1:<puerto>/...
param(
    [string]$UrlAutorizacion = "https://api.backblazeb2.com/b2api/v2/b2_authorize_account",
    [string]$KeyId,
    [securestring]$ApplicationKey,
    [string]$Bucket,
    [string]$Archivo,
    [string]$FileId
)
$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$urlOficial = "https://api.backblazeb2.com/b2api/v2/b2_authorize_account"
if ($UrlAutorizacion -ne $urlOficial) {
    $okLocal = $false
    try {
        $u = [Uri]$UrlAutorizacion
        $okLocal = ($u.Host -eq "127.0.0.1")
    } catch { }
    if (-not $okLocal) {
        Write-Output "La URL de autorizacion solo admite 127.0.0.1 (es para probar el script)."
        Write-Output "NO CONCLUYE"
        exit 2
    }
}

if (-not $KeyId) { $KeyId = Read-Host "keyID" }
if (-not $ApplicationKey) { $ApplicationKey = Read-Host "applicationKey" -AsSecureString }
if (-not $Bucket) { $Bucket = Read-Host "Nombre del bucket" }
if (-not $Archivo) { $Archivo = Read-Host "Nombre de un respaldo real (por ejemplo moneo-20261216T021700Z.tar.age)" }
if (-not $FileId) { $FileId = Read-Host "fileId de ese respaldo" }

$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($ApplicationKey)
try {
    $clave = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
    $basico = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($KeyId + ":" + $clave))
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
    $clave = $null
}

# UNA sola funcion para las cuatro llamadas (autorizar, listar, descargar, borrar), sobre HttpWebRequest: en PowerShell 5.1
# el cmdlet web ya leyo el cuerpo del error y, con Content-Length o gzip, el codigo de B2 se perdia (F5-07d3, corrida real).
# Devuelve el estado HTTP, el code de B2 (solo en errores) y, si fue 200 sin -Rango, el cuerpo ya convertido desde JSON.
# -Rango pide solo el primer byte (bytes=0-0): la descarga de la prueba no baja el respaldo entero.
function Invoke-B2 {
    param([string]$Metodo, [string]$Url, [string]$Autorizacion, [string]$Cuerpo, [switch]$Rango)
    $respuesta = $null
    $flujo = $null
    try {
        # TODO dentro del try: la conexion se abre en GetRequestStream (POST) o en GetResponse (GET). Un DNS caido, un
        # puerto cerrado, un timeout o una URL vacia dan estado 0 y NO CONCLUYE; nunca una excepcion con el codigo de salida 1.
        $peticion = [System.Net.HttpWebRequest]::Create($Url)
        $peticion.Method = $Metodo
        $peticion.Timeout = 60000
        $peticion.UserAgent = "probar-clave.ps1"
        $peticion.AutomaticDecompression = [System.Net.DecompressionMethods]::GZip -bor [System.Net.DecompressionMethods]::Deflate
        $peticion.Headers.Add("Authorization", $Autorizacion)
        if ($Rango) { $peticion.AddRange(0, 0) }
        if ($Cuerpo) {
            $bytes = [Text.Encoding]::UTF8.GetBytes($Cuerpo)
            $peticion.ContentType = "application/json"
            $peticion.ContentLength = $bytes.Length
            $flujo = $peticion.GetRequestStream()
            $flujo.Write($bytes, 0, $bytes.Length)
            $flujo.Close()
            $flujo = $null
        }
        $respuesta = $peticion.GetResponse()
        $estado = [int]$respuesta.StatusCode
        $json = $null
        if (-not $Rango) {
            try {
                $lector = New-Object System.IO.StreamReader($respuesta.GetResponseStream())
                try { $json = $lector.ReadToEnd() | ConvertFrom-Json } finally { $lector.Close() }
            } catch { }
        }
        return @{ Estado = $estado; Code = ""; Json = $json }
    } catch {
        $estado = 0
        $code = ""
        $conRespuesta = $null
        # PowerShell envuelve la excepcion de un metodo .NET en MethodInvocationException: se mira tambien la interna.
        $excepcion = $_.Exception
        if (-not ($excepcion -is [System.Net.WebException]) -and $excepcion.InnerException) { $excepcion = $excepcion.InnerException }
        if ($excepcion -is [System.Net.WebException]) { $conRespuesta = $excepcion.Response }
        if ($conRespuesta) {
            $estado = [int]$conRespuesta.StatusCode
            try {
                $lector = New-Object System.IO.StreamReader($conRespuesta.GetResponseStream())
                try {
                    $cuerpoError = $lector.ReadToEnd() | ConvertFrom-Json
                    if ($cuerpoError.code) { $code = [string]$cuerpoError.code }
                } finally { $lector.Close() }
            } catch { }
            try { $conRespuesta.Close() } catch { }
        }
        # Un error sin codigo se dice (no se deja en blanco): sigue siendo NO CONCLUYE, el criterio no se relaja.
        # Nunca se imprime el mensaje de la excepcion: puede nombrar el servidor.
        if (-not $code) { $code = "(sin codigo)" }
        return @{ Estado = $estado; Code = $code; Json = $null }
    } finally {
        if ($flujo) { try { $flujo.Close() } catch { } }
        if ($respuesta) { try { $respuesta.Close() } catch { } }
    }
}

function Write-Terminar {
    param([string]$Veredicto, [int]$Salida)
    Write-Output $Veredicto
    exit $Salida
}

# --- 1. Autorizar y mirar las capacidades ---
$auth = Invoke-B2 -Metodo "GET" -Url $UrlAutorizacion -Autorizacion ("Basic " + $basico)
$basico = $null
Write-Output ("autorizar: " + $auth.Estado + " " + $auth.Code)
if ($auth.Estado -ne 200 -or -not $auth.Json) { Write-Terminar "NO CONCLUYE" 2 }

$permitido = $auth.Json.allowed
if (-not $permitido -or -not ($permitido.PSObject.Properties.Name -contains "capabilities") -or $null -eq $permitido.capabilities) {
    Write-Output "capacidades: (el campo allowed.capabilities no vino)"
    Write-Terminar "NO CONCLUYE" 2
}
$capacidades = @($permitido.capabilities | ForEach-Object { [string]$_ })
Write-Output ("capacidades: " + ($capacidades -join ","))
if ($capacidades.Count -ne 1 -or $capacidades[0] -ne "writeFiles") {
    Write-Terminar "FALLA" 1
}

$token = $auth.Json.authorizationToken
$api = $auth.Json.apiUrl
$descarga = $auth.Json.downloadUrl
$idBucket = $permitido.bucketId
if (-not $idBucket) { $idBucket = "sin-bucket" }

# --- 2. Las tres operaciones, con un respaldo real ---
$nombreCodificado = (($Archivo -split "/") | ForEach-Object { [Uri]::EscapeDataString($_) }) -join "/"
$listar = Invoke-B2 -Metodo "POST" -Url ($api + "/b2api/v2/b2_list_file_names") -Autorizacion $token -Cuerpo ('{"bucketId":"' + $idBucket + '","maxFileCount":1}')
$bajar = Invoke-B2 -Metodo "GET" -Url ($descarga + "/file/" + $Bucket + "/" + $nombreCodificado) -Autorizacion $token -Rango
$borrar = Invoke-B2 -Metodo "POST" -Url ($api + "/b2api/v2/b2_delete_file_version") -Autorizacion $token -Cuerpo ('{"fileName":"' + $Archivo + '","fileId":"' + $FileId + '"}')
$token = $null

# --- 3. Solo el estado y el code ---
Write-Output ("listar: " + $listar.Estado + " " + $listar.Code)
Write-Output ("descargar: " + $bajar.Estado + " " + $bajar.Code)
Write-Output ("borrar: " + $borrar.Estado + " " + $borrar.Code)

# Cada operacion: DENEGADA (401/403 unauthorized), PUDO (2xx o 404: paso la autorizacion) o NOCONCLUYE (lo demas).
function Get-Resultado {
    param($Op)
    if (($Op.Estado -eq 401 -or $Op.Estado -eq 403) -and $Op.Code -eq "unauthorized") { return "DENEGADA" }
    if (($Op.Estado -ge 200 -and $Op.Estado -lt 300) -or $Op.Estado -eq 404) { return "PUDO" }
    return "NOCONCLUYE"
}
$resultados = @((Get-Resultado $listar), (Get-Resultado $bajar), (Get-Resultado $borrar))
if ($resultados -contains "PUDO") { Write-Terminar "FALLA" 1 }
if ($resultados -contains "NOCONCLUYE") { Write-Terminar "NO CONCLUYE" 2 }
Write-Terminar "OK" 0
