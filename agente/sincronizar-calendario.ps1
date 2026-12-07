<#
.SYNOPSIS
  Sincroniza las reuniones de Outlook con el Calendario GEM (en un solo sentido).

.DESCRIPTION
  Corre cada minuto como tarea programada en la VM de Exchange, con la cuenta de
  servicio svccalendario (permiso de Revisor sobre los calendarios). Para cada
  usuario con correo de Outlook en la app:
    1. Pregunta a Exchange qué cambió desde la última vez (SyncFolderItems, liviano).
    2. Si cambió algo, o toca la lectura completa del día, lee sus reuniones de un
       mes atrás a tres meses adelante y se las envía a la app.
  FLOCK (desde la 1.2): a quien tiene encendido "Escribir en Outlook" le crea,
  mueve y borra las citas de su plan (permiso de Editor sobre ese calendario).
  Desde la 1.3 también escribe sus Slips (trabajo registrado) como citas pasadas
  en Libre. Solo toca citas con la marca de FLOCK (FlockBlockId o FlockSlipId)
  y no las lee como reuniones.
  Se conecta a Exchange por la red interna con la sesión de Windows de la tarea
  (no guarda contraseñas) y a la app solo con conexiones de salida por HTTPS.
  Compatible con Windows PowerShell 5.1 (viene con Windows Server).

.PARAMETER Configuracion
  Archivo JSON con supabaseUrl, agentToken y ewsUrl (por defecto, junto al script).

.PARAMETER SoloFunciones
  Carga las funciones sin sincronizar (para las pruebas).
#>
[CmdletBinding()]
param(
  [string]$Configuracion = '',
  [switch]$SoloFunciones
)

$ErrorActionPreference = 'Stop'
if (-not $Configuracion) { $Configuracion = Join-Path $PSScriptRoot 'configuracion.json' }
$script:Version = '1.3'
# Fin de la última ventana leída (se envía con las reuniones).
$script:VentanaHasta = $null
$script:DiasAtras = 31
$script:DiasAdelante = 92
$script:MaxLotesCambios = 20
$script:LoteDetalles = 50
$script:TiempoEsperaMs = 30000
# FLOCK: marca interna de sus citas (id del bloque o del Slip), versión del
# Slip (cambia al ajustarlo) y tope de cambios por pasada.
$script:CampoFlock = '<t:ExtendedFieldURI DistinguishedPropertySetId="PublicStrings" PropertyName="FlockBlockId" PropertyType="String"/>'
$script:CampoSlip = '<t:ExtendedFieldURI DistinguishedPropertySetId="PublicStrings" PropertyName="FlockSlipId" PropertyType="String"/>'
$script:CampoVersion = '<t:ExtendedFieldURI DistinguishedPropertySetId="PublicStrings" PropertyName="FlockVersion" PropertyType="String"/>'
$script:MaxCambiosFlock = 40
$script:Config = $null
$script:Registro = Join-Path $PSScriptRoot 'registro.log'

# -----------------------------------------------------------------------------
# Utilidades
# -----------------------------------------------------------------------------

function Write-Registro([string]$Texto) {
  try {
    if ((Test-Path $script:Registro) -and (Get-Item $script:Registro).Length -gt 2MB) {
      Move-Item $script:Registro "$($script:Registro).anterior" -Force
    }
    $linea = '{0} {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Texto
    [IO.File]::AppendAllText($script:Registro, $linea + [Environment]::NewLine, [Text.Encoding]::UTF8)
  } catch {
    # sin registro no se detiene la sincronización
  }
}

function New-EwsError([string]$Codigo, [string]$Mensaje) {
  $e = New-Object System.Exception $Mensaje
  $e.Data['Codigo'] = $Codigo
  return $e
}

function Get-CodigoError($Excepcion) {
  $e = $Excepcion
  while ($e) {
    if ($e.Data -and $e.Data.Contains('Codigo')) { return [string]$e.Data['Codigo'] }
    $e = $e.InnerException
  }
  return 'Error'
}

function ConvertTo-XmlSeguro([string]$Texto) {
  return [System.Security.SecurityElement]::Escape($Texto)
}

# -----------------------------------------------------------------------------
# Solicitudes a Exchange (EWS)
# -----------------------------------------------------------------------------

function New-Sobre([string]$Cuerpo) {
  return '<?xml version="1.0" encoding="utf-8"?>' +
    '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"' +
    ' xmlns:t="http://schemas.microsoft.com/exchange/services/2006/types"' +
    ' xmlns:m="http://schemas.microsoft.com/exchange/services/2006/messages">' +
    '<soap:Header><t:RequestServerVersion Version="Exchange2013_SP1"/></soap:Header>' +
    "<soap:Body>$Cuerpo</soap:Body></soap:Envelope>"
}

function New-CarpetaCalendario([string]$Correo) {
  return '<t:DistinguishedFolderId Id="calendar">' +
    "<t:Mailbox><t:EmailAddress>$(ConvertTo-XmlSeguro $Correo)</t:EmailAddress></t:Mailbox>" +
    '</t:DistinguishedFolderId>'
}

function New-SolicitudCambios([string]$Correo, [string]$Estado) {
  $estadoXml = ''
  if ($Estado) { $estadoXml = "<m:SyncState>$(ConvertTo-XmlSeguro $Estado)</m:SyncState>" }
  return New-Sobre ('<m:SyncFolderItems>' +
    '<m:ItemShape><t:BaseShape>IdOnly</t:BaseShape></m:ItemShape>' +
    "<m:SyncFolderId>$(New-CarpetaCalendario $Correo)</m:SyncFolderId>" +
    $estadoXml +
    '<m:MaxChangesReturned>512</m:MaxChangesReturned>' +
    '</m:SyncFolderItems>')
}

function New-SolicitudVista([string]$Correo, [string]$Inicio, [string]$Fin) {
  return New-Sobre ('<m:FindItem Traversal="Shallow">' +
    '<m:ItemShape><t:BaseShape>IdOnly</t:BaseShape></m:ItemShape>' +
    "<m:CalendarView MaxEntriesReturned=""1000"" StartDate=""$Inicio"" EndDate=""$Fin""/>" +
    "<m:ParentFolderIds>$(New-CarpetaCalendario $Correo)</m:ParentFolderIds>" +
    '</m:FindItem>')
}

$script:CamposReunion = @(
  'item:Subject', 'item:Sensitivity', 'item:Body', 'calendar:Start', 'calendar:End', 'calendar:IsAllDayEvent',
  'calendar:Location', 'calendar:Organizer', 'calendar:RequiredAttendees', 'calendar:OptionalAttendees',
  'calendar:IsCancelled', 'calendar:LegacyFreeBusyStatus', 'calendar:MyResponseType', 'calendar:IsRecurring',
  'item:ReminderIsSet', 'item:ReminderMinutesBeforeStart', 'calendar:UID', 'calendar:RecurrenceId'
)

function New-SolicitudDetalles([string[]]$Ids) {
  $campos = ($script:CamposReunion | ForEach-Object { "<t:FieldURI FieldURI=""$_""/>" }) -join ''
  $items = ($Ids | ForEach-Object { "<t:ItemId Id=""$(ConvertTo-XmlSeguro $_)""/>" }) -join ''
  return New-Sobre ('<m:GetItem>' +
    '<m:ItemShape><t:BaseShape>IdOnly</t:BaseShape><t:BodyType>Text</t:BodyType>' +
    "<t:AdditionalProperties>$campos$($script:CampoFlock)$($script:CampoSlip)</t:AdditionalProperties></m:ItemShape>" +
    "<m:ItemIds>$items</m:ItemIds></m:GetItem>")
}

# --- FLOCK: citas del plan del día ---------------------------------------------

# Hora en el formato de EWS (UTC). Acepta texto ISO o DateTime (PowerShell 7
# convierte solo las fechas del JSON).
function ConvertTo-HoraEws($Valor) {
  if ($Valor -is [datetime]) {
    $utc = $Valor.ToUniversalTime()
  } else {
    $utc = [DateTimeOffset]::Parse([string]$Valor, [Globalization.CultureInfo]::InvariantCulture).UtcDateTime
  }
  return $utc.ToString('yyyy-MM-ddTHH:mm:ssZ', [Globalization.CultureInfo]::InvariantCulture)
}

# Citas de FLOCK del calendario desde una hora (las de antes no se tocan). Con
# $Campo = CampoSlip, las de los Slips.
function New-SolicitudCitasFlock([string]$Correo, $Desde, [string]$Campo = $script:CampoFlock) {
  return New-Sobre ('<m:FindItem Traversal="Shallow">' +
    '<m:ItemShape><t:BaseShape>IdOnly</t:BaseShape><t:AdditionalProperties>' +
    '<t:FieldURI FieldURI="item:Subject"/><t:FieldURI FieldURI="calendar:Start"/><t:FieldURI FieldURI="calendar:End"/>' +
    $Campo + $script:CampoVersion + '</t:AdditionalProperties></m:ItemShape>' +
    '<m:IndexedPageItemView MaxEntriesReturned="500" Offset="0" BasePoint="Beginning"/>' +
    '<m:Restriction><t:And>' +
    "<t:Exists>$Campo</t:Exists>" +
    '<t:IsGreaterThanOrEqualTo><t:FieldURI FieldURI="calendar:Start"/>' +
    "<t:FieldURIOrConstant><t:Constant Value=""$(ConvertTo-HoraEws $Desde)""/></t:FieldURIOrConstant>" +
    '</t:IsGreaterThanOrEqualTo></t:And></m:Restriction>' +
    "<m:ParentFolderIds>$(New-CarpetaCalendario $Correo)</m:ParentFolderIds>" +
    '</m:FindItem>')
}

function New-PropiedadVersion($Bloque) {
  if (-not $Bloque.version) { return '' }
  return "<t:ExtendedProperty>$($script:CampoVersion)<t:Value>$(ConvertTo-XmlSeguro ([string]$Bloque.version))</t:Value></t:ExtendedProperty>"
}

function New-CamposCita($Bloque, [string]$Campo = $script:CampoFlock, [string]$Estado = 'Tentative') {
  return "<t:Subject>$(ConvertTo-XmlSeguro ([string]$Bloque.subject))</t:Subject>" +
    "<t:Body BodyType=""Text"">$(ConvertTo-XmlSeguro ([string]$Bloque.body))</t:Body>" +
    '<t:ReminderIsSet>false</t:ReminderIsSet>' +
    "<t:ExtendedProperty>$Campo<t:Value>$([long]$Bloque.id)</t:Value></t:ExtendedProperty>" +
    (New-PropiedadVersion $Bloque) +
    "<t:Start>$(ConvertTo-HoraEws $Bloque.start_at)</t:Start>" +
    "<t:End>$(ConvertTo-HoraEws $Bloque.end_at)</t:End>" +
    "<t:LegacyFreeBusyStatus>$Estado</t:LegacyFreeBusyStatus>"
}

# Cita nueva: sin alarma y sin invitar a nadie. Los bloques van en Tentativo;
# los Slips (trabajo ya hecho), en Libre.
function New-SolicitudCrearCita([string]$Correo, $Bloque, [string]$Campo = $script:CampoFlock, [string]$Estado = 'Tentative') {
  return New-Sobre ('<m:CreateItem SendMeetingInvitations="SendToNone">' +
    "<m:SavedItemFolderId>$(New-CarpetaCalendario $Correo)</m:SavedItemFolderId>" +
    "<m:Items><t:CalendarItem>$(New-CamposCita $Bloque $Campo $Estado)</t:CalendarItem></m:Items>" +
    '</m:CreateItem>')
}

function New-CampoCambiado([string]$Uri, [string]$Xml) {
  return "<t:SetItemField><t:FieldURI FieldURI=""$Uri""/><t:CalendarItem>$Xml</t:CalendarItem></t:SetItemField>"
}

# Mueve una cita (hora y asunto), sin avisar a nadie. Un Slip ajustado también
# cambia el texto (lleva la nota) y su versión.
function New-SolicitudMoverCita([string]$Id, $Bloque) {
  $extra = ''
  if ($Bloque.version) {
    $extra = (New-CampoCambiado 'item:Body' "<t:Body BodyType=""Text"">$(ConvertTo-XmlSeguro ([string]$Bloque.body))</t:Body>") +
      "<t:SetItemField>$($script:CampoVersion)<t:CalendarItem>$(New-PropiedadVersion $Bloque)</t:CalendarItem></t:SetItemField>"
  }
  return New-Sobre ('<m:UpdateItem ConflictResolution="AlwaysOverwrite" SendMeetingInvitationsOrCancellations="SendToNone">' +
    "<m:ItemChanges><t:ItemChange><t:ItemId Id=""$(ConvertTo-XmlSeguro $Id)""/><t:Updates>" +
    (New-CampoCambiado 'item:Subject' "<t:Subject>$(ConvertTo-XmlSeguro ([string]$Bloque.subject))</t:Subject>") +
    (New-CampoCambiado 'calendar:Start' "<t:Start>$(ConvertTo-HoraEws $Bloque.start_at)</t:Start>") +
    (New-CampoCambiado 'calendar:End' "<t:End>$(ConvertTo-HoraEws $Bloque.end_at)</t:End>") +
    $extra +
    '</t:Updates></t:ItemChange></m:ItemChanges></m:UpdateItem>')
}

function New-SolicitudBorrarCitas([string[]]$Ids) {
  $items = ($Ids | ForEach-Object { "<t:ItemId Id=""$(ConvertTo-XmlSeguro $_)""/>" }) -join ''
  return New-Sobre ('<m:DeleteItem DeleteType="HardDelete" SendMeetingCancellations="SendToNone">' +
    "<m:ItemIds>$items</m:ItemIds></m:DeleteItem>")
}

# -----------------------------------------------------------------------------
# Respuestas de Exchange
# -----------------------------------------------------------------------------

function Get-Hijo($Nodo, [string]$Nombre) {
  if (-not $Nodo) { return $null }
  return $Nodo.SelectSingleNode("*[local-name()='$Nombre']")
}

function Get-Texto($Nodo, [string]$Nombre) {
  $hijo = Get-Hijo $Nodo $Nombre
  if ($hijo) { return $hijo.InnerText.Trim() }
  return ''
}

function Get-MensajesRespuesta([string]$Xml, [string]$Operacion) {
  $doc = New-Object System.Xml.XmlDocument
  try {
    $doc.LoadXml($Xml)
  } catch {
    throw (New-EwsError 'RespuestaInvalida' 'Exchange devolvió una respuesta que no es XML.')
  }
  $falla = $doc.SelectSingleNode("//*[local-name()='Body']/*[local-name()='Fault']")
  if ($falla) {
    $codigo = Get-Texto (Get-Hijo $falla 'detail') 'ResponseCode'
    if (-not $codigo) { $codigo = 'Fault' }
    throw (New-EwsError $codigo (Get-Texto $falla 'faultstring'))
  }
  $ruta = "//*[local-name()='${Operacion}Response']/*[local-name()='ResponseMessages']/*[local-name()='${Operacion}ResponseMessage']"
  return @($doc.SelectNodes($ruta))
}

function Assert-Exito($Mensaje) {
  if (-not $Mensaje) { throw (New-EwsError 'RespuestaInvalida' 'Exchange no devolvió ningún resultado.') }
  $clase = $Mensaje.GetAttribute('ResponseClass')
  if ($clase -ne 'Success' -and $clase -ne 'Warning') {
    $codigo = Get-Texto $Mensaje 'ResponseCode'
    if (-not $codigo) { $codigo = 'Error' }
    throw (New-EwsError $codigo (Get-Texto $Mensaje 'MessageText'))
  }
}

function Read-Cambios([string]$Xml) {
  $mensaje = @(Get-MensajesRespuesta $Xml 'SyncFolderItems')[0]
  Assert-Exito $mensaje
  $cambios = Get-Hijo $mensaje 'Changes'
  $cantidad = 0
  if ($cambios) {
    $cantidad = @($cambios.ChildNodes | Where-Object { $_.LocalName -in @('Create', 'Update', 'Delete') }).Count
  }
  return [pscustomobject]@{
    Estado        = Get-Texto $mensaje 'SyncState'
    Cambios       = $cantidad
    IncluyeUltimo = (Get-Texto $mensaje 'IncludesLastItemInRange') -ne 'false'
  }
}

function Read-IdsVista([string]$Xml) {
  $mensaje = @(Get-MensajesRespuesta $Xml 'FindItem')[0]
  Assert-Exito $mensaje
  $ids = New-Object System.Collections.Generic.List[string]
  $items = Get-Hijo (Get-Hijo $mensaje 'RootFolder') 'Items'
  if ($items) {
    foreach ($item in $items.ChildNodes) {
      $id = Get-Hijo $item 'ItemId'
      if ($id -and $id.GetAttribute('Id')) { $ids.Add($id.GetAttribute('Id')) }
    }
  }
  return $ids.ToArray()
}

$script:PatronEnlace = 'https://(?:teams\.microsoft\.com/l/meetup-join|teams\.live\.com/meet|[\w-]+\.zoom\.us/[jw]|meet\.google\.com)/[^\s<>"'')\]]+'

function Get-EnlaceReunion([string[]]$Textos) {
  foreach ($texto in $Textos) {
    if ($texto) {
      $m = [regex]::Match($texto, $script:PatronEnlace, 'IgnoreCase')
      if ($m.Success) { return ($m.Value -replace '[.,;:!?]+$', '') }
    }
  }
  return $null
}

function Get-Correo($Buzon) {
  $direccion = Get-Texto $Buzon 'EmailAddress'
  if ($direccion -like '*@*') { return $direccion.ToLowerInvariant() }
  return $null
}

function Get-Asistentes($Lista, [bool]$Opcional) {
  $resultado = New-Object System.Collections.Generic.List[object]
  if ($Lista) {
    foreach ($asistente in $Lista.ChildNodes) {
      $buzon = Get-Hijo $asistente 'Mailbox'
      $correo = Get-Correo $buzon
      $nombre = Get-Texto $buzon 'Name'
      if (-not $nombre) { $nombre = $correo }
      if (-not $nombre) { $nombre = 'Sin nombre' }
      $respuesta = Get-Texto $asistente 'ResponseType'
      if (-not $respuesta) { $respuesta = $null }
      $resultado.Add([ordered]@{ name = $nombre; email = $correo; response = $respuesta; optional = $Opcional })
    }
  }
  return $resultado.ToArray()
}

function Get-TextoONulo($Nodo, [string]$Nombre) {
  $texto = Get-Texto $Nodo $Nombre
  if ($texto) { return $texto }
  return $null
}

# Reuniones de una respuesta de GetItem. Se omiten las privadas, las citas de
# FLOCK y las que Exchange no entregó (por ejemplo, por falta de permiso).
function Read-Reuniones([string]$Xml) {
  $reuniones = New-Object System.Collections.Generic.List[object]
  foreach ($mensaje in (Get-MensajesRespuesta $Xml 'GetItem')) {
    if ($mensaje.GetAttribute('ResponseClass') -ne 'Success') { continue }
    $items = Get-Hijo $mensaje 'Items'
    if (-not $items) { continue }
    foreach ($item in $items.ChildNodes) {
      if ($item.LocalName -ne 'CalendarItem') { continue }
      if ((Get-Texto $item 'Sensitivity') -eq 'Private') { continue }
      if (Get-Hijo $item 'ExtendedProperty') { continue }
      $idNodo = Get-Hijo $item 'ItemId'
      $inicio = Get-Texto $item 'Start'
      if (-not $idNodo -or -not $inicio) { continue }
      $fin = Get-Texto $item 'End'
      if (-not $fin) { $fin = $inicio }
      $ubicacion = Get-TextoONulo $item 'Location'
      $organizador = Get-Hijo (Get-Hijo $item 'Organizer') 'Mailbox'
      $asistentes = @(Get-Asistentes (Get-Hijo $item 'RequiredAttendees') $false) + @(Get-Asistentes (Get-Hijo $item 'OptionalAttendees') $true)
      # Identificador permanente (no cambia al mover una serie): UID + repetición.
      $itemId = $idNodo.GetAttribute('Id')
      $uid = Get-Texto $item 'UID'
      $clave = $itemId
      if ($uid) { $clave = "$uid|$(Get-Texto $item 'RecurrenceId')" }
      # Recordatorio que tiene en Outlook (minutos antes), si está activado.
      $recordatorio = $null
      $minutos = 0
      if ((Get-Texto $item 'ReminderIsSet') -eq 'true' -and [int]::TryParse((Get-Texto $item 'ReminderMinutesBeforeStart'), [ref]$minutos)) {
        $recordatorio = $minutos
      }
      $reuniones.Add([ordered]@{
          event_key       = $clave
          item_id         = $itemId
          subject         = Get-Texto $item 'Subject'
          start_at        = $inicio
          end_at          = $fin
          all_day         = (Get-Texto $item 'IsAllDayEvent') -eq 'true'
          location        = $ubicacion
          organizer_name  = Get-TextoONulo $organizador 'Name'
          organizer_email = Get-Correo $organizador
          attendees       = [object[]]$asistentes
          join_url        = Get-EnlaceReunion @($ubicacion, (Get-Texto $item 'Body'))
          is_recurring    = (Get-Texto $item 'IsRecurring') -eq 'true'
          is_cancelled    = (Get-Texto $item 'IsCancelled') -eq 'true'
          show_as         = Get-TextoONulo $item 'LegacyFreeBusyStatus'
          my_response     = Get-TextoONulo $item 'MyResponseType'
          reminder_minutes = $recordatorio
        })
    }
  }
  return $reuniones.ToArray()
}

# Citas de FLOCK de una respuesta de FindItem.
function Read-CitasFlock([string]$Xml) {
  $mensaje = @(Get-MensajesRespuesta $Xml 'FindItem')[0]
  Assert-Exito $mensaje
  $citas = New-Object System.Collections.Generic.List[object]
  $items = Get-Hijo (Get-Hijo $mensaje 'RootFolder') 'Items'
  if ($items) {
    foreach ($item in $items.ChildNodes) {
      $id = Get-Hijo $item 'ItemId'
      if (-not $id) { continue }
      # La marca (bloque o Slip) y la versión vienen como propiedades extendidas.
      $marca = ''
      $version = ''
      foreach ($propiedad in @($item.SelectNodes("*[local-name()='ExtendedProperty']"))) {
        $nombre = (Get-Hijo $propiedad 'ExtendedFieldURI').GetAttribute('PropertyName')
        if ($nombre -eq 'FlockVersion') { $version = Get-Texto $propiedad 'Value' } else { $marca = Get-Texto $propiedad 'Value' }
      }
      $citas.Add([pscustomobject]@{
          Id       = $id.GetAttribute('Id')
          BloqueId = $marca
          Version  = $version
          Asunto   = Get-Texto $item 'Subject'
          Inicio   = Get-Texto $item 'Start'
          Fin      = Get-Texto $item 'End'
        })
    }
  }
  return $citas.ToArray()
}

function Read-IdCreado([string]$Xml) {
  $mensaje = @(Get-MensajesRespuesta $Xml 'CreateItem')[0]
  Assert-Exito $mensaje
  $id = Get-Hijo (Get-Hijo (Get-Hijo $mensaje 'Items') 'CalendarItem') 'ItemId'
  if (-not $id) { throw (New-EwsError 'RespuestaInvalida' 'Exchange no devolvió la cita creada.') }
  return $id.GetAttribute('Id')
}

# Revisa cada resultado (una cita que ya no existe al borrarla no es un error).
function Assert-Respuestas([string]$Xml, [string]$Operacion) {
  foreach ($mensaje in (Get-MensajesRespuesta $Xml $Operacion)) {
    if ($Operacion -eq 'DeleteItem' -and (Get-Texto $mensaje 'ResponseCode') -eq 'ErrorItemNotFound') { continue }
    Assert-Exito $mensaje
  }
}

function Get-EstadoPorError([string]$Codigo) {
  if ($Codigo -in @('ErrorNonExistentMailbox', 'ErrorInvalidSmtpAddress')) { return 'no_encontrado' }
  if ($Codigo -in @('ErrorAccessDenied', 'ErrorFolderNotFound', 'ErrorItemNotFound')) { return 'sin_permiso' }
  return 'error'
}

function Get-DetalleEstado([string]$Estado, [string]$Codigo, [string]$Mensaje) {
  switch ($Estado) {
    'sin_permiso' { return 'La cuenta de servicio no tiene permiso de Revisor sobre este calendario.' }
    'no_encontrado' { return 'No existe un buzón con ese correo en Exchange.' }
    default {
      $texto = "${Codigo}: $Mensaje"
      if ($texto.Length -gt 500) { $texto = $texto.Substring(0, 500) }
      return $texto
    }
  }
}

# -----------------------------------------------------------------------------
# Conexiones
# -----------------------------------------------------------------------------

# Llama a EWS con la sesión de Windows de la tarea (Kerberos/NTLM): sin contraseñas guardadas.
function Invoke-Ews([string]$Cuerpo) {
  $solicitud = [Net.HttpWebRequest]::Create($script:Config.ewsUrl)
  $solicitud.Method = 'POST'
  $solicitud.ContentType = 'text/xml; charset=utf-8'
  $solicitud.UseDefaultCredentials = $true
  $solicitud.Timeout = $script:TiempoEsperaMs
  $bytes = [Text.Encoding]::UTF8.GetBytes($Cuerpo)
  $respuesta = $null
  try {
    $flujo = $solicitud.GetRequestStream()
    $flujo.Write($bytes, 0, $bytes.Length)
    $flujo.Close()
    $respuesta = $solicitud.GetResponse()
  } catch {
    $e = $_.Exception
    while ($e -and -not ($e -is [Net.WebException])) { $e = $e.InnerException }
    if ($e -and $e.Response) {
      $respuesta = $e.Response
    } else {
      throw (New-EwsError 'SinConexion' "No se pudo conectar con Exchange: $($_.Exception.Message)")
    }
  }
  try {
    $codigoHttp = [int]$respuesta.StatusCode
    if ($codigoHttp -eq 401) {
      throw (New-EwsError 'SinAutorizacion' 'Exchange no aceptó la cuenta de la tarea. La tarea programada debe correr como svccalendario.')
    }
    $lector = New-Object IO.StreamReader($respuesta.GetResponseStream(), [Text.Encoding]::UTF8)
    $texto = $lector.ReadToEnd()
    $lector.Close()
    if ($codigoHttp -ge 400 -and $texto -notmatch 'Envelope') {
      throw (New-EwsError "HTTP$codigoHttp" "Exchange respondió con el código $codigoHttp.")
    }
    return $texto
  } finally {
    $respuesta.Close()
  }
}

# Llama a la app (Edge Function outlook-agent) por HTTPS.
function Invoke-App($Datos) {
  $json = ConvertTo-Json -InputObject $Datos -Depth 8 -Compress
  $parametros = @{
    Uri         = "$($script:Config.supabaseUrl.TrimEnd('/'))/functions/v1/outlook-agent"
    Method      = 'Post'
    Headers     = @{ 'x-agent-token' = $script:Config.agentToken }
    ContentType = 'application/json; charset=utf-8'
    Body        = [Text.Encoding]::UTF8.GetBytes($json)
    TimeoutSec  = 60
  }
  if ($PSVersionTable.PSVersion.Major -lt 6) { $parametros.UseBasicParsing = $true }
  return Invoke-RestMethod @parametros
}

function Save-Resultado([string]$UsuarioId, [string]$Estado, $Detalle, $EstadoEws, $Reuniones, [bool]$Completa) {
  $eventos = $null
  if ($null -ne $Reuniones) { $eventos = [object[]]$Reuniones }
  $null = Invoke-App ([ordered]@{
      action     = 'save'
      user_id    = $UsuarioId
      status     = $Estado
      detail     = $Detalle
      sync_state = $EstadoEws
      events     = $eventos
      full       = $Completa
      window_to  = $script:VentanaHasta
    })
}

# -----------------------------------------------------------------------------
# Sincronización
# -----------------------------------------------------------------------------

function Read-Ventana([string]$Correo) {
  $ahora = (Get-Date).ToUniversalTime()
  $inicio = $ahora.AddDays(-$script:DiasAtras).ToString('yyyy-MM-ddTHH:mm:ssZ')
  $fin = $ahora.AddDays($script:DiasAdelante).ToString('yyyy-MM-ddTHH:mm:ssZ')
  $script:VentanaHasta = $fin
  $ids = @(Read-IdsVista (Invoke-Ews (New-SolicitudVista $Correo $inicio $fin)))
  $reuniones = New-Object System.Collections.Generic.List[object]
  for ($i = 0; $i -lt $ids.Count; $i += $script:LoteDetalles) {
    $lote = $ids[$i..([Math]::Min($i + $script:LoteDetalles, $ids.Count) - 1)]
    foreach ($r in (Read-Reuniones (Invoke-Ews (New-SolicitudDetalles $lote)))) { $reuniones.Add($r) }
  }
  return $reuniones.ToArray()
}

# Devuelve 'sin_cambios', 'actualizado' o 'error'. Si Exchange no acepta la
# cuenta de la tarea, lanza el error (afecta a todos los usuarios).
function Sync-Usuario($Usuario) {
  $estado = [string]$Usuario.sync_state
  $completa = [bool]$Usuario.needs_full -or -not $estado
  $cambio = $false
  try {
    $lotes = 0
    while ($lotes -lt $script:MaxLotesCambios) {
      $lotes++
      try {
        $resultado = Read-Cambios (Invoke-Ews (New-SolicitudCambios $Usuario.email $estado))
      } catch {
        if ((Get-CodigoError $_.Exception) -eq 'ErrorInvalidSyncStateData' -and $estado) {
          $estado = ''
          $completa = $true
          continue
        }
        throw
      }
      if ($estado -and $resultado.Cambios -gt 0) { $cambio = $true }
      $estado = $resultado.Estado
      if ($resultado.IncluyeUltimo) { break }
    }

    if (-not $completa -and -not $cambio) {
      Save-Resultado $Usuario.user_id 'ok' $null $estado $null $false
      return 'sin_cambios'
    }

    $reuniones = @(Read-Ventana $Usuario.email)
    Save-Resultado $Usuario.user_id 'ok' $null $estado $reuniones $completa
    Write-Registro "$($Usuario.email): $(@($reuniones).Count) reuniones leídas$(if ($completa) { ' (lectura completa)' })"
    return 'actualizado'
  } catch {
    $codigo = Get-CodigoError $_.Exception
    if ($codigo -eq 'SinAutorizacion') { throw }
    $estadoFinal = Get-EstadoPorError $codigo
    $detalle = Get-DetalleEstado $estadoFinal $codigo $_.Exception.Message
    Write-Registro "$($Usuario.email): $codigo $($_.Exception.Message)"
    try { Save-Resultado $Usuario.user_id $estadoFinal $detalle $null $null $false } catch { Write-Registro "No se pudo guardar el error: $($_.Exception.Message)" }
    return 'error'
  }
}

# FLOCK: deja el calendario con las citas que dice la app. Crea las que faltan,
# mueve las que cambiaron y borra las que sobran (solo citas con la marca de
# FLOCK, desde $Desde). Si la persona borró una, la app no la vuelve a pedir.
# $Tipo: Campo (marca), Clave ('block_id' o 'slip_id') y Estado (Tentative/Free).
# Suma los cambios a $script:CambiosFlock y devuelve cuántas citas sobraban.
function Sync-CitasFlock([string]$Correo, $Desde, $Elementos, $Tipo, $Resultados) {
  $citas = @(Read-CitasFlock (Invoke-Ews (New-SolicitudCitasFlock $Correo $Desde $Tipo.Campo)))
  $deseados = @{}
  foreach ($elemento in $Elementos) { $deseados[[string]$elemento.id] = $elemento }
  $nuevo = { param($Id, $OutlookId, $Quitada) [ordered]@{ $Tipo.Clave = [long]$Id; outlook_id = $OutlookId; removed = $Quitada } }

  $enOutlook = @{}
  $porBorrar = New-Object System.Collections.Generic.List[string]
  foreach ($cita in $citas) {
    $clave = [string]$cita.BloqueId
    if ($deseados.ContainsKey($clave) -and -not $enOutlook.ContainsKey($clave)) {
      $enOutlook[$clave] = $cita
      continue
    }
    $porBorrar.Add($cita.Id)
    # De lo que ya no va en Outlook (p. ej., "no cumplido") se olvida la cita.
    if (-not $deseados.ContainsKey($clave) -and $clave -match '^\d{1,15}$') {
      $Resultados.Add((& $nuevo $clave $null $false))
    }
  }

  $borrar = @($porBorrar | Select-Object -First ([Math]::Max(0, $script:MaxCambiosFlock - $script:CambiosFlock)))
  if ($borrar.Count -gt 0) {
    Assert-Respuestas (Invoke-Ews (New-SolicitudBorrarCitas $borrar)) 'DeleteItem'
    $script:CambiosFlock += $borrar.Count
  }

  foreach ($elemento in $Elementos) {
    $clave = [string]$elemento.id
    $cita = $enOutlook[$clave]
    if ($cita) {
      $igual = $cita.Asunto -ceq [string]$elemento.subject -and
        (ConvertTo-HoraEws $cita.Inicio) -eq (ConvertTo-HoraEws $elemento.start_at) -and
        (ConvertTo-HoraEws $cita.Fin) -eq (ConvertTo-HoraEws $elemento.end_at) -and
        [string]$cita.Version -ceq [string]$elemento.version
      if (-not $igual -and $script:CambiosFlock -lt $script:MaxCambiosFlock) {
        Assert-Respuestas (Invoke-Ews (New-SolicitudMoverCita $cita.Id $elemento)) 'UpdateItem'
        $script:CambiosFlock++
      }
      if ([string]$elemento.outlook_id -cne $cita.Id) { $Resultados.Add((& $nuevo $clave $cita.Id $false)) }
    } elseif ($elemento.outlook_id) {
      # Tenía cita y ya no está: la borró la persona. No se vuelve a crear.
      $Resultados.Add((& $nuevo $clave $null $true))
    } elseif ($script:CambiosFlock -lt $script:MaxCambiosFlock) {
      $id = Read-IdCreado (Invoke-Ews (New-SolicitudCrearCita $Correo $elemento $Tipo.Campo $Tipo.Estado))
      $script:CambiosFlock++
      $Resultados.Add((& $nuevo $clave $id $false))
    }
  }
  return $porBorrar.Count
}

# FLOCK de una persona: los bloques del plan (desde hoy) y, desde la 1.3, sus
# Slips (de los últimos 30 días). Devuelve lo que informó a la app.
function Sync-Flock($Objetivo) {
  $script:CambiosFlock = 0
  $resultados = New-Object System.Collections.Generic.List[object]
  $bloques = @($Objetivo.blocks | Where-Object { $_ })
  $sobran = Sync-CitasFlock $Objetivo.email $Objetivo.since $bloques @{ Campo = $script:CampoFlock; Clave = 'block_id'; Estado = 'Tentative' } $resultados
  $limpio = $bloques.Count -eq 0 -and $sobran -le $script:MaxCambiosFlock
  if ($Objetivo.slips_since) {
    $slips = @($Objetivo.slips | Where-Object { $_ })
    $sobranSlips = Sync-CitasFlock $Objetivo.email $Objetivo.slips_since $slips @{ Campo = $script:CampoSlip; Clave = 'slip_id'; Estado = 'Free' } $resultados
    $limpio = $limpio -and $slips.Count -eq 0 -and $sobran + $sobranSlips -le $script:MaxCambiosFlock
  }
  $informe = [ordered]@{
    action  = 'flock'
    user_id = $Objetivo.user_id
    results = [object[]]$resultados.ToArray()
    cleaned = $limpio
  }
  if ($resultados.Count -gt 0 -or $limpio) { $null = Invoke-App $informe }
  if ($script:CambiosFlock -gt 0) { Write-Registro "FLOCK $($Objetivo.email): $($script:CambiosFlock) cambios en Outlook" }
  return $informe
}

function Start-Sincronizacion {
  if (-not (Test-Path $Configuracion)) { throw "Falta el archivo de configuración: $Configuracion" }
  $script:Config = Get-Content $Configuracion -Raw -Encoding UTF8 | ConvertFrom-Json
  foreach ($campo in @('supabaseUrl', 'agentToken', 'ewsUrl')) {
    if (-not $script:Config.$campo) { throw "Falta '$campo' en $Configuracion" }
  }
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  $respuesta = Invoke-App ([ordered]@{ action = 'targets'; version = $script:Version; host = $env:COMPUTERNAME })
  $usuarios = @($respuesta.targets)
  $resumen = @{ sin_cambios = 0; actualizado = 0; error = 0 }
  try {
    foreach ($usuario in $usuarios) { $resumen[(Sync-Usuario $usuario)]++ }
  } catch {
    # La cuenta de la tarea no entra a Exchange: se avisa en todos, sin borrar sus reuniones.
    $mensaje = $_.Exception.Message
    foreach ($usuario in $usuarios) {
      try { Save-Resultado $usuario.user_id 'error' $mensaje $null $null $false } catch { }
    }
    throw
  }
  # FLOCK: después de leer, escribe los planes (un error no detiene a los demás).
  foreach ($objetivo in @($respuesta.flock | Where-Object { $_ })) {
    try {
      $null = Sync-Flock $objetivo
    } catch {
      $codigo = Get-CodigoError $_.Exception
      if ($codigo -eq 'ErrorAccessDenied') {
        Write-Registro "FLOCK $($objetivo.email): falta el permiso de Editor de svccalendario sobre este calendario."
      } else {
        Write-Registro "FLOCK $($objetivo.email): $codigo $($_.Exception.Message)"
      }
    }
  }
  if ($resumen.actualizado -gt 0 -or $resumen.error -gt 0) {
    Write-Registro ("{0} usuarios: {1} actualizados, {2} sin cambios, {3} con error" -f $usuarios.Count, $resumen.actualizado, $resumen.sin_cambios, $resumen.error)
  }
  return $resumen
}

if (-not $SoloFunciones) {
  try {
    $null = Start-Sincronizacion
  } catch {
    Write-Registro "ERROR: $($_.Exception.Message)"
    exit 1
  }
}
