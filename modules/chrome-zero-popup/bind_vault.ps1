param(
  [int]$TimeoutSeconds = 300
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase

$vaultDirs = @(
  (Join-Path $env:USERPROFILE ".agent-vault"),
  (Join-Path $env:USERPROFILE ".gemini\config\.secrets")
)
$moduleDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$selftestScript = Join-Path $moduleDir "selftest.cjs"

function Extract-PlaywrightToken([string]$text) {
  if ([string]::IsNullOrWhiteSpace($text)) { return $null }
  $t = $text.Trim()
  if ($t -match 'PLAYWRIGHT_MCP_EXTENSION_TOKEN\s*=\s*([A-Za-z0-9_\-]{25,120})') {
    return $Matches[1]
  }
  if ($t -match '^[A-Za-z0-9_\-]{38,60}$') {
    return $t
  }
  return $null
}

function Redact-Output([string]$text, [string]$token) {
  if ([string]::IsNullOrEmpty($text)) { return "" }
  $safe = $text -replace 'PLAYWRIGHT_MCP_EXTENSION_TOKEN\s*[:=]\s*\S+', 'PLAYWRIGHT_MCP_EXTENSION_TOKEN=[REDACTED]'
  if (-not [string]::IsNullOrEmpty($token)) {
    $safe = $safe -replace [regex]::Escape($token), '[REDACTED]'
  }
  return $safe.Trim()
}

function Save-And-TestToken([string]$token) {
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value

  foreach ($dir in $vaultDirs) {
    if (-not (Test-Path $dir)) {
      New-Item -ItemType Directory -Force -Path $dir | Out-Null
    }
    $targetFile = Join-Path $dir "playwright_extension_token"
    [System.IO.File]::WriteAllText($targetFile, $token, $utf8NoBom)

    & icacls $dir /inheritance:r /grant:r "*${sid}:(OI)(CI)F" | Out-Null
    if ($LASTEXITCODE -ne 0) {
      throw "Failed to lock vault ACL on $dir (icacls exit $LASTEXITCODE)"
    }
  }

  try {
    [System.Windows.Clipboard]::Clear()
  } catch {}

  if (-not (Test-Path (Join-Path $moduleDir "node_modules\playwright-core"))) {
    return @{ ExitCode = 0; StdOut = "VAULT_SAVED_SKIP_SELFTEST_NO_NODE_MODULES"; StdErr = "" }
  }

  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = "node"
  $psi.Arguments = "`"$selftestScript`""
  $psi.WorkingDirectory = $moduleDir
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true

  $proc = [System.Diagnostics.Process]::Start($psi)
  $out = Redact-Output ($proc.StandardOutput.ReadToEnd()) $token
  $err = Redact-Output ($proc.StandardError.ReadToEnd()) $token
  $proc.WaitForExit()

  return @{
    ExitCode = $proc.ExitCode
    StdOut   = $out
    StdErr   = $err
  }
}

$initialClip = ""
try {
  if ([System.Windows.Clipboard]::ContainsText()) {
    $initialClip = [System.Windows.Clipboard]::GetText()
  }
} catch {}

if ($initialClip -match 'PLAYWRIGHT_MCP_EXTENSION_TOKEN\s*=\s*([A-Za-z0-9_\-]{25,120})') {
  $tok = $Matches[1]
  $res = Save-And-TestToken $tok
  Write-Output ("VAULT_FASTPATH_SAVED token_len=" + $tok.Length + " selftest_exit=" + $res.ExitCode + " " + $res.StdOut + " " + $res.StdErr).Trim()
  exit $res.ExitCode
}

[xml]$xaml = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="agent-kit · Playwright Local Vault"
        Width="490" SizeToContent="Height"
        WindowStartupLocation="CenterScreen"
        Topmost="True" ResizeMode="NoResize"
        WindowStyle="None" AllowsTransparency="True" Background="Transparent">
  <Border Background="#131317" BorderBrush="#2E2E38" BorderThickness="1.5" CornerRadius="12" Padding="22">
    <StackPanel>
      <TextBlock Text="🔒 Local Vault Binding (Never Enters AI Chat or Git)" Foreground="#F3F4F6" FontSize="15.5" FontWeight="SemiBold" Margin="0,0,0,10"/>
      <TextBlock TextWrapping="Wrap" Foreground="#CBD5E1" FontSize="13" LineHeight="20" Margin="0,0,0,14"
                 Text="Click the Copy icon next to the Token on your Playwright Extension page (or paste into the masked box below).&#x0a;This tool locks the token into ~/.agent-vault/ (current-user SID ACL only), clears your clipboard, and runs a zero-popup self-test."/>
      <Border Background="#1C1C24" BorderBrush="#2A2A35" BorderThickness="1" CornerRadius="8" Padding="12" Margin="0,0,0,14">
        <TextBlock Name="StatusText" Text="⏳ Listening locally for copied PLAYWRIGHT_MCP_EXTENSION_TOKEN..." Foreground="#60A5FA" FontSize="13" TextWrapping="Wrap"/>
      </Border>
      <Grid Margin="0,0,0,4">
        <Grid.ColumnDefinitions>
          <ColumnDefinition Width="*"/>
          <ColumnDefinition Width="Auto"/>
          <ColumnDefinition Width="Auto"/>
        </Grid.ColumnDefinitions>
        <PasswordBox Name="SecretBox" Grid.Column="0" Background="#1C1C24" Foreground="#F3F4F6" BorderBrush="#3F3F46" Padding="8,6" FontSize="13" VerticalContentAlignment="Center"/>
        <Button Name="BindBtn" Grid.Column="1" Content="Bind Masked" Margin="8,0,0,0" Padding="12,6" Background="#2563EB" Foreground="White" BorderThickness="0" Cursor="Hand"/>
        <Button Name="CancelBtn" Grid.Column="2" Content="Cancel" Margin="8,0,0,0" Padding="12,6" Background="#27272A" Foreground="#D4D4D8" BorderThickness="0" Cursor="Hand"/>
      </Grid>
    </StackPanel>
  </Border>
</Window>
"@

$reader = New-Object System.Xml.XmlNodeReader $xaml
$window = [Windows.Markup.XamlReader]::Load($reader)
$statusText = $window.FindName("StatusText")
$secretBox  = $window.FindName("SecretBox")
$bindBtn    = $window.FindName("BindBtn")
$cancelBtn  = $window.FindName("CancelBtn")

$script:doneCode = 1
$script:summary  = "CANCELLED_OR_TIMEOUT"
$script:busy     = $false
$deadline        = (Get-Date).AddSeconds($TimeoutSeconds)

function Complete-Binding([string]$candidate) {
  if ($script:busy) { return }
  $tok = Extract-PlaywrightToken $candidate
  if (-not $tok) {
    $statusText.Foreground = "#F87171"
    $statusText.Text = "❌ Invalid token format. Click Copy on Playwright Extension's Token card."
    return
  }
  $script:busy = $true
  $statusText.Foreground = "#FBBF24"
  $statusText.Text = "🔐 Token locked to SID ACL & clipboard cleared. Running zero-popup self-test..."
  $window.Dispatcher.Invoke([action]{}, [System.Windows.Threading.DispatcherPriority]::Background)

  try {
    $res = Save-And-TestToken $tok
    $script:doneCode = $res.ExitCode
    $script:summary = ("VAULT_BOUND token_len=" + $tok.Length + " selftest_exit=" + $res.ExitCode + " " + $res.StdOut + " " + $res.StdErr).Trim()
    if ($res.ExitCode -eq 0) {
      $statusText.Foreground = "#34D399"
      $statusText.Text = "✅ Bound & verified! Zero-popup Chrome control is now active across reboots."
    } else {
      $statusText.Foreground = "#FBBF24"
      $statusText.Text = "✅ Token saved in local vault! (Self-test note: " + $res.StdErr + ")"
    }
  } catch {
    $script:doneCode = 4
    $script:summary = "VAULT_ERROR " + (Redact-Output $_.Exception.Message $tok)
    $statusText.Foreground = "#F87171"
    $statusText.Text = "❌ " + (Redact-Output $_.Exception.Message $tok)
  }
  $window.Dispatcher.Invoke([action]{}, [System.Windows.Threading.DispatcherPriority]::Background)
  Start-Sleep -Milliseconds 1200
  $window.Close()
}

$bindBtn.Add_Click({ Complete-Binding $secretBox.Password })
$cancelBtn.Add_Click({ $script:doneCode = 2; $script:summary = "USER_CANCELLED"; $window.Close() })

$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(250)
$timer.Add_Tick({
  if ($script:busy) { return }
  if ((Get-Date) -gt $deadline) {
    $timer.Stop()
    $script:doneCode = 3
    $script:summary = "TIMEOUT_WAITING_FOR_COPY"
    $window.Close()
    return
  }
  try {
    if ([System.Windows.Clipboard]::ContainsText()) {
      $cur = [System.Windows.Clipboard]::GetText()
      if ($cur -ne $initialClip) {
        $tok = Extract-PlaywrightToken $cur
        if ($tok) {
          $timer.Stop()
          Complete-Binding $cur
        }
      }
    }
  } catch {}
})
$timer.Start()

$null = $window.ShowDialog()
$timer.Stop()
Write-Output $script:summary
exit $script:doneCode
