# Hot-Pluggable Native Overview-Style Top-Right Todo HUD (v3.0 - Tri-Model Usage Bar, PS5.1 Encoding-Safe, ASCII-only source)
param(
    [string]$StateDir = ""
)

$ErrorActionPreference = "SilentlyContinue"

$script:pluginRoot = Split-Path -Parent $PSScriptRoot
$script:pluginManifest = Join-Path $script:pluginRoot "plugin.json"
if (-not $StateDir) {
    $StateDir = Join-Path $script:pluginRoot ".state"
}
$script:StateDir = $StateDir
if (-not (Test-Path $script:StateDir)) {
    New-Item -ItemType Directory -Force -Path $script:StateDir | Out-Null
}
$script:errLogFile = Join-Path $script:StateDir "hud_runtime.log"

try {
    $createdNew = $false
    $script:mutex = New-Object System.Threading.Mutex($true, "Local\AntigravityHudTestV30", [ref]$createdNew)
    if (-not $createdNew) {
        exit 0
    }

    $script:selfScriptPath = $PSCommandPath
    $script:bootScriptTicks = if ($script:selfScriptPath -and (Test-Path $script:selfScriptPath)) { (Get-Item $script:selfScriptPath).LastWriteTimeUtc.Ticks } else { 0 }

    Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase, System.Drawing

    Add-Type -ReferencedAssemblies @("System.Drawing") @"
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;

public static class Win32Hud {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    public struct OverviewRect {
        public bool Found;
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
        public int Width;
    }

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("dwmapi.dll")]
    public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out RECT pvAttribute, int cbAttribute);

    [DllImport("user32.dll")]
    public static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll", EntryPoint = "GetWindowLong")]
    public static extern int GetWindowLong(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll", EntryPoint = "SetWindowLong")]
    public static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);

    public static void SetClickThrough(IntPtr hWnd, bool clickThrough) {
        if (hWnd == IntPtr.Zero) return;
        const int GWL_EXSTYLE = -20;
        const int WS_EX_TRANSPARENT = 0x00000020;
        const int WS_EX_TOOLWINDOW  = 0x00000080;
        const int WS_EX_NOACTIVATE  = 0x08000000;
        int ex = GetWindowLong(hWnd, GWL_EXSTYLE);
        int desired = ex | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;
        if (clickThrough) {
            desired |= WS_EX_TRANSPARENT;
        } else {
            desired &= ~WS_EX_TRANSPARENT;
        }
        if (desired != ex) {
            SetWindowLong(hWnd, GWL_EXSTYLE, desired);
        }
    }

    public static bool GetVisibleBounds(IntPtr hWnd, out RECT rect) {
        int hr = DwmGetWindowAttribute(hWnd, 9, out rect, Marshal.SizeOf(typeof(RECT)));
        if (hr == 0 && (rect.Right - rect.Left) > 50) return true;
        return GetWindowRect(hWnd, out rect);
    }

    public static string GetTitle(IntPtr hWnd) {
        if (hWnd == IntPtr.Zero) return "";
        var sb = new StringBuilder(512);
        GetWindowText(hWnd, sb, 512);
        return sb.ToString();
    }

    private static bool IsOuterCanvas(byte r, byte g, byte b) {
        // Overview outer background is #070708 (7,7,8); tolerate slight rendering variance
        return r <= 12 && g <= 12 && b <= 14;
    }

    private static bool IsBorderColor(byte r, byte g, byte b) {
        // Overview border / divider is #212125 (33,33,37)
        return Math.Abs((int)r - 33) <= 5 && Math.Abs((int)g - 33) <= 5 && Math.Abs((int)b - 37) <= 5;
    }

    private static bool IsCardBodyColor(byte r, byte g, byte b) {
        // #131317 (19,19,23) or #19191E (25,25,30)
        return r >= 14 && r <= 32 && g >= 14 && g <= 32 && b >= 18 && b <= 36;
    }

    private static void ReadPixel(byte[] buf, int stride, int scanLeft, int scanTop, int scanW, int scanH, int absX, int absY, out byte r, out byte g, out byte b) {
        int ox = absX - scanLeft;
        int oy = absY - scanTop;
        if (ox < 0 || ox >= scanW || oy < 0 || oy >= scanH) {
            r = 0; g = 0; b = 0;
            return;
        }
        int idx = oy * stride + ox * 4;
        b = buf[idx];
        g = buf[idx + 1];
        r = buf[idx + 2];
    }

    private static bool IsHudRow(bool hudVisible, int y, int hudTop, int hudBottom) {
        return hudVisible && y >= (hudTop - 2) && y <= (hudBottom + 2);
    }

    public static OverviewRect FindOverviewRect(
        int hostLeft, int hostTop, int hostRight, int hostBottom,
        bool hudVisible, int hudLeft, int hudTop, int hudRight, int hudBottom)
    {
        OverviewRect result = new OverviewRect();
        result.Found = false;

        int hostW = hostRight - hostLeft;
        int hostH = hostBottom - hostTop;
        if (hostW < 700 || hostH < 300) return result;

        int scanLeft = Math.Max(hostLeft, hostRight - 650);
        int scanTop = hostTop + 56;
        int scanRight = hostRight - 4;
        int scanBottom = Math.Min(hostBottom - 4, hostTop + 980);
        int scanW = scanRight - scanLeft;
        int scanH = scanBottom - scanTop;
        if (scanW < 300 || scanH < 120) return result;

        byte[] buf = null;
        int stride = 0;

        Bitmap bmp = null;
        Graphics gfx = null;
        try {
            bmp = new Bitmap(scanW, scanH, PixelFormat.Format32bppArgb);
            gfx = Graphics.FromImage(bmp);
            gfx.CopyFromScreen(scanLeft, scanTop, 0, 0, new Size(scanW, scanH), CopyPixelOperation.SourceCopy);
            gfx.Dispose();
            gfx = null;

            BitmapData bdata = bmp.LockBits(new Rectangle(0, 0, scanW, scanH), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
            try {
                stride = bdata.Stride;
                buf = new byte[stride * scanH];
                Marshal.Copy(bdata.Scan0, buf, 0, buf.Length);
            } finally {
                bmp.UnlockBits(bdata);
            }
        } catch {
            return result;
        } finally {
            if (gfx != null) gfx.Dispose();
            if (bmp != null) bmp.Dispose();
        }

        if (buf == null) return result;
        return FindOverviewFromBuffer(
            buf, stride, scanLeft, scanTop, scanW, scanH,
            hostLeft, hostTop, hostRight, hostBottom,
            hudVisible, hudLeft, hudTop, hudRight, hudBottom);
    }

    public static OverviewRect FindOverviewFromBuffer(
        byte[] buf, int stride, int scanLeft, int scanTop, int scanW, int scanH,
        int hostLeft, int hostTop, int hostRight, int hostBottom,
        bool hudVisible, int hudLeft, int hudTop, int hudRight, int hudBottom)
    {
        OverviewRect result = new OverviewRect();
        result.Found = false;
        int scanRight = scanLeft + scanW;
        int scanBottom = scanTop + scanH;

        int foundL = -1;
        int foundR = -1;
        int seedY = -1;

        int maxProbeY = Math.Min(scanBottom - 24, hostTop + 460);
        for (int py = hostTop + 95; py <= maxProbeY; py += 10) {
            if (IsHudRow(hudVisible, py, hudTop, hudBottom)) continue;

            int minRightX = Math.Max(scanLeft + 260, hostRight - 100);
            for (int xr = scanRight - 4; xr >= minRightX; xr--) {
                byte r, g, b;
                ReadPixel(buf, stride, scanLeft, scanTop, scanW, scanH, xr, py, out r, out g, out b);
                if (!IsBorderColor(r, g, b)) continue;

                // Right side of right border: either #070708 outer canvas OR neutral scrollbar track/thumb
                int outHitsR = 0;
                for (int dx = 2; dx <= 6; dx += 2) {
                    if (xr + dx < scanRight) {
                        byte or1, og1, ob1;
                        ReadPixel(buf, stride, scanLeft, scanTop, scanW, scanH, xr + dx, py, out or1, out og1, out ob1);
                        if (IsOuterCanvas(or1, og1, ob1) || (Math.Abs((int)or1 - (int)og1) <= 4 && Math.Abs((int)or1 - (int)ob1) <= 6 && or1 >= 42)) {
                            outHitsR++;
                        }
                    }
                }
                if (outHitsR < 2) continue;

                byte ir, ig, ib;
                ReadPixel(buf, stride, scanLeft, scanTop, scanW, scanH, xr - 4, py, out ir, out ig, out ib);
                if (IsOuterCanvas(ir, ig, ib)) continue;

                int minLeftX = Math.Max(scanLeft + 4, xr - 580);
                int maxLeftX = xr - 240;
                for (int xl = maxLeftX; xl >= minLeftX; xl--) {
                    byte lr, lg, lb;
                    ReadPixel(buf, stride, scanLeft, scanTop, scanW, scanH, xl, py, out lr, out lg, out lb);
                    if (!IsBorderColor(lr, lg, lb)) continue;

                    int outHitsL = 0;
                    for (int dx = 2; dx <= 6; dx += 2) {
                        if (xl - dx >= scanLeft) {
                            byte ol1, og1, ob1;
                            ReadPixel(buf, stride, scanLeft, scanTop, scanW, scanH, xl - dx, py, out ol1, out og1, out ob1);
                            if (IsOuterCanvas(ol1, og1, ob1)) outHitsL++;
                        }
                    }
                    if (outHitsL < 2) continue;

                    byte ilr, ilg, ilb;
                    ReadPixel(buf, stride, scanLeft, scanTop, scanW, scanH, xl + 4, py, out ilr, out ilg, out ilb);
                    if (IsOuterCanvas(ilr, ilg, ilb)) continue;

                    // Verify interior has #131317 / #19191E card surface
                    int bodyHits = 0;
                    int sampleCount = 16;
                    for (int si = 1; si <= sampleCount; si++) {
                        int sx = xl + 12 + ((xr - xl - 24) * si) / (sampleCount + 1);
                        byte sr, sg, sb;
                        ReadPixel(buf, stride, scanLeft, scanTop, scanW, scanH, sx, py, out sr, out sg, out sb);
                        if (IsCardBodyColor(sr, sg, sb)) bodyHits++;
                    }
                    if (bodyHits < 9) continue;

                    // Verify vertical border continuity on both left and right borders
                    int vertHits = 0;
                    int[] offsets = new int[] { -16, -8, 8, 16 };
                    for (int oi = 0; oi < offsets.Length; oi++) {
                        int cy = py + offsets[oi];
                        if (cy < scanTop || cy >= scanBottom || IsHudRow(hudVisible, cy, hudTop, hudBottom)) continue;
                        byte crL, cgL, cbL, crR, cgR, cbR;
                        ReadPixel(buf, stride, scanLeft, scanTop, scanW, scanH, xl, cy, out crL, out cgL, out cbL);
                        ReadPixel(buf, stride, scanLeft, scanTop, scanW, scanH, xr, cy, out crR, out cgR, out cbR);
                        if (IsBorderColor(crL, cgL, cbL) && IsBorderColor(crR, cgR, cbR)) {
                            vertHits++;
                        }
                    }
                    if (vertHits >= 2) {
                        foundL = xl;
                        foundR = xr;
                        seedY = py;
                        break;
                    }
                }
                if (foundL >= 0) break;
            }
            if (foundL >= 0) break;
        }

        if (foundL < 0 || foundR < 0 || seedY < 0) return result;

        // Walk upward along left border to locate approximate ovTop
        int ovTop = seedY;
        for (int y = seedY; y >= scanTop; y--) {
            if (IsHudRow(hudVisible, y, hudTop, hudBottom)) continue;
            byte r, g, b;
            ReadPixel(buf, stride, scanLeft, scanTop, scanW, scanH, foundL, y, out r, out g, out b);
            if (IsOuterCanvas(r, g, b)) break;
            ovTop = y;
        }

        // Walk downward along x = borderL until rounded corner exits into #070708 outer canvas
        int cornerStartY = -1;
        for (int y = seedY; y < scanBottom - 2; y++) {
            if (IsHudRow(hudVisible, y, hudTop, hudBottom)) continue;

            byte r0, g0, b0, r1, g1, b1;
            ReadPixel(buf, stride, scanLeft, scanTop, scanW, scanH, foundL, y, out r0, out g0, out b0);
            ReadPixel(buf, stride, scanLeft, scanTop, scanW, scanH, foundL + 1, y, out r1, out g1, out b1);

            if (IsOuterCanvas(r0, g0, b0) && IsOuterCanvas(r1, g1, b1)) {
                if (IsHudRow(hudVisible, y + 1, hudTop, hudBottom)) {
                    cornerStartY = y;
                    break;
                }
                byte nr0, ng0, nb0;
                ReadPixel(buf, stride, scanLeft, scanTop, scanW, scanH, foundL, y + 1, out nr0, out ng0, out nb0);
                if (IsOuterCanvas(nr0, ng0, nb0)) {
                    cornerStartY = y;
                    break;
                }
            }
        }

        int ovBottom = scanBottom;
        if (cornerStartY >= 0) {
            // Find exact flat bottom edge past the 12px corner radius
            int xA = foundL + 24;
            int xB = (foundL + foundR) / 2;
            int xC = foundR - 24;
            int lastCardY = cornerStartY;
            int outerStreak = 0;
            int maxBottomSearch = Math.Min(scanBottom - 1, cornerStartY + 22);

            for (int y2 = cornerStartY; y2 <= maxBottomSearch; y2++) {
                if (hudVisible && y2 >= (hudTop - 1) && y2 <= (hudBottom + 1)) {
                    if (outerStreak >= 1) {
                        ovBottom = lastCardY;
                        break;
                    }
                    continue;
                }
                byte ra, ga, ba, rb, gb, bb, rc, gc, bc;
                ReadPixel(buf, stride, scanLeft, scanTop, scanW, scanH, xA, y2, out ra, out ga, out ba);
                ReadPixel(buf, stride, scanLeft, scanTop, scanW, scanH, xB, y2, out rb, out gb, out bb);
                ReadPixel(buf, stride, scanLeft, scanTop, scanW, scanH, xC, y2, out rc, out gc, out bc);

                if (IsOuterCanvas(ra, ga, ba) && IsOuterCanvas(rb, gb, bb) && IsOuterCanvas(rc, gc, bc)) {
                    outerStreak++;
                    if (outerStreak >= 2) {
                        ovBottom = lastCardY;
                        break;
                    }
                } else {
                    outerStreak = 0;
                    lastCardY = y2;
                }
            }
            if (outerStreak == 1) {
                ovBottom = lastCardY;
            } else if (outerStreak == 0) {
                ovBottom = Math.Min(scanBottom, cornerStartY + 9);
            }
        }

        result.Found = true;
        result.Left = foundL;
        result.Top = ovTop;
        result.Right = foundR;
        result.Bottom = ovBottom;
        result.Width = foundR - foundL + 1;
        return result;
    }
}
"@

    $script:boardsFile = Join-Path $script:StateDir "todo_boards.json"
    $script:uiPrefFile = Join-Path $script:StateDir "hud_prefs.json"
    $script:stopFlag   = Join-Path $script:StateDir "hud_stop.flag"
    $boardsFile = $script:boardsFile
    $uiPrefFile = $script:uiPrefFile

    # Unicode glyphs via codepoints so PS 5.1 ANSI/GBK file encoding can NEVER corrupt strings
    $STR_CHECK  = [string][char]0x2713  # checkmark
    $STR_DOT    = [string][char]0x25CF  # solid circle
    $STR_CIRCLE = [string][char]0x25CB  # hollow circle
    $STR_DASH   = [string][char]0x2013  # en-dash

    # v3.0 usage-bar glyphs / Chinese labels (all via codepoints; source stays pure ASCII)
    $STR_LOCK    = [char]::ConvertFromUtf32(0x1F512)
    $STR_CHEV_R  = [string][char]0x203A
    $STR_CHEV_D  = [string][char]0x25BE
    $STR_SEP     = " | "
    $CN_RESET    = ([string][char]0x91CD) + [char]0x7F6E                                   # reset
    $CN_LEFT     = ([string][char]0x5269) + [char]0x4F59                                   # remaining
    $CN_LOCKON   = ([string][char]0x7EAF) + [char]0x4F1A + [char]0x5458 + [char]0x9501 + [char]0x5DF2 + [char]0x5F00 + [char]0x542F   # pure-membership lock enabled
    $CN_NOCHARGE = ([string][char]0x6263) + [char]0x8D39                                   # billing deduction
    $CN_LOCKOFF  = ([string][char]0x672A) + [char]0x5F00 + [char]0x542F                     # not enabled

    $script:isCollapsed        = $false
    $script:usageExpanded      = $false
    $script:showDetailRow      = $false
    $script:alwaysShowUsageBar = $true
    if (Test-Path $uiPrefFile) {
        try {
            $rawPref = [System.IO.File]::ReadAllText($uiPrefFile, [System.Text.Encoding]::UTF8)
            $pref = $rawPref | ConvertFrom-Json
            if ($null -ne $pref.isCollapsed)   { $script:isCollapsed   = [bool]$pref.isCollapsed }
            if ($null -ne $pref.usageExpanded) { $script:usageExpanded = [bool]$pref.usageExpanded }
            if ($null -ne $pref.showDetailRow) { $script:showDetailRow = [bool]$pref.showDetailRow }
        } catch {}
    }

    # Read-modify-write so keys owned by usage_aggregator.mjs (alwaysShowUsageBar) are preserved
    function Save-Prefs {
        try {
            $h = [ordered]@{}
            if (Test-Path $uiPrefFile) {
                try {
                    $old = [System.IO.File]::ReadAllText($uiPrefFile, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
                    if ($null -ne $old) { foreach ($pp in $old.PSObject.Properties) { $h[$pp.Name] = $pp.Value } }
                } catch {}
            }
            $h["isCollapsed"]   = $script:isCollapsed
            $h["usageExpanded"] = $script:usageExpanded
            $h["showDetailRow"] = $script:showDetailRow
            $json = ($h | ConvertTo-Json)
            [System.IO.File]::WriteAllText($uiPrefFile, $json, (New-Object System.Text.UTF8Encoding($false)))
        } catch {}
    }

    $xamlString = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="Todo Native Overview HUD"
        WindowStyle="None"
        AllowsTransparency="True"
        Background="Transparent"
        Topmost="True"
        ShowActivated="False"
        ShowInTaskbar="False"
        SizeToContent="WidthAndHeight"
        ResizeMode="NoResize"
        UseLayoutRounding="True"
        SnapsToDevicePixels="True"
        TextOptions.TextFormattingMode="Display">
    <Window.Resources>
        <Style TargetType="ToolTip">
            <Setter Property="Background" Value="#19191D"/>
            <Setter Property="BorderBrush" Value="#212125"/>
            <Setter Property="BorderThickness" Value="1"/>
            <Setter Property="Foreground" Value="#BCBDC6"/>
            <Setter Property="FontSize" Value="11.5"/>
            <Setter Property="Padding" Value="8,4"/>
        </Style>
        <Style x:Key="DarkScrollThumb" TargetType="{x:Type Thumb}">
            <Setter Property="OverridesDefaultStyle" Value="True"/>
            <Setter Property="IsTabStop" Value="False"/>
            <Setter Property="Template">
                <Setter.Value>
                    <ControlTemplate TargetType="{x:Type Thumb}">
                        <Border Background="#2A2A32" CornerRadius="2.5" Margin="1,2,2,2"/>
                    </ControlTemplate>
                </Setter.Value>
            </Setter>
        </Style>
        <Style x:Key="DarkScrollBar" TargetType="{x:Type ScrollBar}">
            <Setter Property="OverridesDefaultStyle" Value="True"/>
            <Setter Property="Width" Value="6"/>
            <Setter Property="MinWidth" Value="6"/>
            <Setter Property="Background" Value="Transparent"/>
            <Setter Property="Template">
                <Setter.Value>
                    <ControlTemplate TargetType="{x:Type ScrollBar}">
                        <Grid Background="Transparent">
                            <Track x:Name="PART_Track" IsDirectionReversed="True">
                                <Track.Thumb>
                                    <Thumb Style="{StaticResource DarkScrollThumb}"/>
                                </Track.Thumb>
                            </Track>
                        </Grid>
                    </ControlTemplate>
                </Setter.Value>
            </Setter>
        </Style>
    </Window.Resources>
    <Border x:Name="CardBorder"
            Width="421"
            CornerRadius="12"
            Background="#131317"
            BorderBrush="#212125"
            BorderThickness="1"
            TextOptions.TextFormattingMode="Ideal"
            TextOptions.TextRenderingMode="ClearType"
            UseLayoutRounding="True"
            SnapsToDevicePixels="True">
        <StackPanel>
            <!-- Module 1 (Top): Tri-Model Real-Time Quota Section (Always coexists, independently collapsible!) -->
            <Border x:Name="UsagePill"
                    Visibility="Collapsed"
                    Background="Transparent"
                    CornerRadius="11,11,0,0"
                    Padding="14,7,14,7"
                    Cursor="Hand">
                <Grid>
                    <Grid.ColumnDefinitions>
                        <ColumnDefinition Width="*"/>
                        <ColumnDefinition Width="Auto"/>
                    </Grid.ColumnDefinitions>
                    <TextBlock x:Name="TxtUsagePill"
                               Grid.Column="0"
                               FontFamily="Segoe UI Variable Text, Noto Sans SC, Microsoft YaHei UI, Segoe UI"
                               FontSize="12"
                               FontWeight="Normal"
                               VerticalAlignment="Center"
                               TextTrimming="CharacterEllipsis"/>
                    <TextBlock x:Name="TxtUsagePillChevron"
                               Grid.Column="1"
                               Foreground="#89898B"
                               FontSize="13"
                               Margin="8,-1,0,0"
                               VerticalAlignment="Center"/>
                </Grid>
            </Border>

            <Border x:Name="UsageBar"
                    Visibility="Collapsed"
                    Background="Transparent"
                    Padding="14,4,14,6"
                    Cursor="Hand">
                <StackPanel>
                    <WrapPanel>
                        <Border x:Name="CapG" CornerRadius="6" Padding="7,2,7,2" Margin="0,0,5,3" BorderThickness="1" Background="#19191D" BorderBrush="#26262C">
                            <TextBlock x:Name="TxtCapG" FontFamily="Segoe UI Variable Text, Noto Sans SC, Microsoft YaHei UI" FontSize="11.5" FontWeight="Normal" Foreground="#9898A2"/>
                        </Border>
                        <Border x:Name="CapC" CornerRadius="6" Padding="7,2,7,2" Margin="0,0,5,3" BorderThickness="1" Background="#19191D" BorderBrush="#26262C">
                            <TextBlock x:Name="TxtCapC" FontFamily="Segoe UI Variable Text, Noto Sans SC, Microsoft YaHei UI" FontSize="11.5" FontWeight="Normal" Foreground="#9898A2"/>
                        </Border>
                        <Border x:Name="CapX" CornerRadius="6" Padding="7,2,7,2" Margin="0,0,5,3" BorderThickness="1" Background="#19191D" BorderBrush="#26262C">
                            <TextBlock x:Name="TxtCapX" FontFamily="Segoe UI Variable Text, Noto Sans SC, Microsoft YaHei UI" FontSize="11.5" FontWeight="Normal" Foreground="#9898A2"/>
                        </Border>
                        <Border x:Name="CapPlus" CornerRadius="6" Padding="6,2,7,2" Margin="0,0,0,3" BorderThickness="1" Background="#19191D" BorderBrush="#26262C">
                            <TextBlock x:Name="TxtCapPlus" FontSize="11" FontWeight="Normal" Foreground="#7E9E8E" FontFamily="Segoe UI Emoji, Segoe UI Symbol, Segoe UI"/>
                        </Border>
                    </WrapPanel>
                    <Border x:Name="UsageDetailRow" Height="18" Visibility="Collapsed">
                        <TextBlock x:Name="TxtDetailRow" FontFamily="Segoe UI Variable Text, Noto Sans SC, Microsoft YaHei UI" FontSize="11" Foreground="#7E7E87" VerticalAlignment="Center" TextTrimming="CharacterEllipsis"/>
                    </Border>
                    <TextBlock x:Name="TxtUsageCard" Visibility="Collapsed" FontFamily="Segoe UI Variable Text, Noto Sans SC, Microsoft YaHei UI" FontSize="12" Foreground="#A1A1AA" TextWrapping="Wrap" Margin="0,4,0,4" LineHeight="19"/>
                </StackPanel>
            </Border>

            <!-- Clean 1px Overview divider between Quota module and Todo List module -->
            <Border x:Name="QuotaTodoDivider"
                    Height="1"
                    Background="#212125"
                    Visibility="Collapsed"/>

            <!-- Module 2 (Bottom): Overview-Style Live Strikethrough Todo List (15px Noto Sans SC, auto-disappears when done!) -->
            <Border x:Name="HeaderBar"
                    Background="Transparent"
                    CornerRadius="0,0,0,0"
                    Padding="16,11,16,11"
                    Cursor="Hand">
                <Grid>
                    <Grid.ColumnDefinitions>
                        <ColumnDefinition Width="Auto"/>
                        <ColumnDefinition Width="Auto"/>
                        <ColumnDefinition Width="*"/>
                        <ColumnDefinition Width="Auto"/>
                    </Grid.ColumnDefinitions>

                    <TextBlock x:Name="TxtHeaderLabel"
                               Grid.Column="0"
                               Text="Todo List"
                               FontFamily="Segoe UI Variable Text, Noto Sans SC, Microsoft YaHei UI, Segoe UI"
                               Foreground="#8E8E93"
                               FontSize="15"
                               FontWeight="SemiBold"
                               VerticalAlignment="Center"/>

                    <Border x:Name="CountPill"
                            Grid.Column="1"
                            Background="#1C1C21"
                            CornerRadius="9"
                            Padding="8,2"
                            Margin="8,0,0,0"
                            VerticalAlignment="Center">
                        <TextBlock x:Name="TxtCount"
                                   Text="0/0"
                                   FontFamily="Segoe UI Variable Text, Noto Sans SC, Microsoft YaHei UI, Segoe UI"
                                   Foreground="#A1A1AA"
                                   FontSize="13"
                                   FontWeight="SemiBold"
                                   VerticalAlignment="Center"
                                   HorizontalAlignment="Center"/>
                    </Border>

                    <TextBlock x:Name="TxtMiniUsage"
                               Grid.Column="2"
                               Margin="7,0,6,0"
                               FontSize="11.5"
                               FontWeight="SemiBold"
                               VerticalAlignment="Center"
                               TextTrimming="CharacterEllipsis"
                               Visibility="Collapsed"/>

                    <Grid Grid.Column="3" VerticalAlignment="Center" HorizontalAlignment="Right">
                        <Path x:Name="ChevronExpanded"
                              Width="14" Height="14"
                              Data="M 2,4.5 L 7,9.5 L 12,4.5"
                              Stroke="#8E8E93"
                              StrokeThickness="1.7"
                              StrokeStartLineCap="Round"
                              StrokeEndLineCap="Round"
                              StrokeLineJoin="Round"
                              VerticalAlignment="Center"
                              HorizontalAlignment="Center"/>
                        <TextBlock x:Name="ChevronCollapsed"
                                   Text="&#x203A;"
                                   Foreground="#8E8E93"
                                   FontSize="17"
                                   Margin="0,-2,0,0"
                                   VerticalAlignment="Center"
                                   HorizontalAlignment="Center"
                                   Visibility="Collapsed"/>
                    </Grid>
                </Grid>
            </Border>

            <Border x:Name="HeaderDivider"
                    Height="1"
                    Background="#212125"/>

            <ScrollViewer x:Name="ItemsScroller"
                          MaxHeight="340"
                          VerticalScrollBarVisibility="Auto"
                          HorizontalScrollBarVisibility="Disabled"
                          Margin="0,0,0,6"
                          Padding="0,6,0,4">
                <ScrollViewer.Resources>
                    <Style TargetType="{x:Type ScrollBar}" BasedOn="{StaticResource DarkScrollBar}"/>
                </ScrollViewer.Resources>
                <StackPanel x:Name="ItemsHost"/>
            </ScrollViewer>
        </StackPanel>
    </Border>
</Window>
"@

    $window = [Windows.Markup.XamlReader]::Parse($xamlString)

    $cardBorder       = $window.FindName("CardBorder")
    $headerBar        = $window.FindName("HeaderBar")
    $headerDivider    = $window.FindName("HeaderDivider")
    $quotaTodoDivider = $window.FindName("QuotaTodoDivider")
    $itemsScroller    = $window.FindName("ItemsScroller")
    $itemsHost        = $window.FindName("ItemsHost")
    $txtCount         = $window.FindName("TxtCount")
    $chevronExpanded  = $window.FindName("ChevronExpanded")
    $chevronCollapsed = $window.FindName("ChevronCollapsed")
    $txtMiniUsage     = $window.FindName("TxtMiniUsage")
    $usagePill        = $window.FindName("UsagePill")
    $txtUsagePill     = $window.FindName("TxtUsagePill")
    $txtUsagePillChev = $window.FindName("TxtUsagePillChevron")
    $usageBar         = $window.FindName("UsageBar")
    $capG             = $window.FindName("CapG")
    $capC             = $window.FindName("CapC")
    $capX             = $window.FindName("CapX")
    $capPlus          = $window.FindName("CapPlus")
    $txtCapG          = $window.FindName("TxtCapG")
    $txtCapC          = $window.FindName("TxtCapC")
    $txtCapX          = $window.FindName("TxtCapX")
    $txtCapPlus       = $window.FindName("TxtCapPlus")
    $usageDetailRow   = $window.FindName("UsageDetailRow")
    $txtDetailRow     = $window.FindName("TxtDetailRow")
    $txtUsageCard     = $window.FindName("TxtUsageCard")

    $brushConverter = New-Object System.Windows.Media.BrushConverter
    $script:brushCache = @{}
    function Get-Brush([string]$hex) {
        if (-not $script:brushCache.ContainsKey($hex)) {
            $script:brushCache[$hex] = $brushConverter.ConvertFromString($hex)
        }
        return $script:brushCache[$hex]
    }

    $script:selfHwnd             = [IntPtr]::Zero
    $script:activeClient         = "antigravity"
    $script:cachedHostHwnd       = [IntPtr]::Zero
    $script:lastRenderHash       = ""
    $script:seenBoardIds         = @{}
    $script:localCompletedMap    = @{}
    $script:lastOverviewScanAt   = [DateTime]::MinValue
    $script:lastOverviewHostKey  = ""
    $script:cachedOverviewResult = $null
    $script:isCurrentlyVisible   = $false

    try {
        $initProc = Get-Process -Name "Antigravity", "Codex", "OpenAI.Codex" -ErrorAction SilentlyContinue |
            Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } | Select-Object -First 1
        if ($initProc) {
            $script:cachedHostHwnd = $initProc.MainWindowHandle
            if ($initProc.ProcessName -imatch 'Codex') { $script:activeClient = "codex" }
        }
    } catch {}

    $window.Add_SourceInitialized({
        try {
            $script:selfHwnd = (New-Object System.Windows.Interop.WindowInteropHelper($window)).Handle
            [Win32Hud]::SetClickThrough($script:selfHwnd, $true)
            $src = [System.Windows.Interop.HwndSource]::FromHwnd($script:selfHwnd)
            if ($null -ne $src) {
                $src.Add_Hook({
                    param($hwnd, $msg, $wParam, $lParam, [ref]$handled)
                    # WM_MOUSEACTIVATE = 0x0021 -> MA_NOACTIVATE = 3 (never steal focus from host IDE)
                    if ($msg -eq 0x0021) {
                        $handled.Value = $true
                        return [IntPtr]3
                    }
                    return [IntPtr]::Zero
                })
            }
        } catch {}
    })

    function Convert-RectToDip($leftPx, $topPx, $rightPx, $bottomPx) {
        $src = [System.Windows.PresentationSource]::FromVisual($window)
        if ($null -ne $src -and $null -ne $src.CompositionTarget) {
            $m = $src.CompositionTarget.TransformFromDevice
            $tl = $m.Transform((New-Object System.Windows.Point($leftPx, $topPx)))
            $br = $m.Transform((New-Object System.Windows.Point($rightPx, $bottomPx)))
            return @{ Left = $tl.X; Top = $tl.Y; Right = $br.X; Bottom = $br.Y }
        }
        return @{ Left = [double]$leftPx; Top = [double]$topPx; Right = [double]$rightPx; Bottom = [double]$bottomPx }
    }

    function Convert-WindowDipToDevice {
        $l = $window.Left
        $t = $window.Top
        $w = if ($window.ActualWidth -gt 10) { $window.ActualWidth } else { $cardBorder.Width }
        $h = if ($window.ActualHeight -gt 10) { $window.ActualHeight } else { 80 }
        $src = [System.Windows.PresentationSource]::FromVisual($window)
        if ($null -ne $src -and $null -ne $src.CompositionTarget) {
            $m = $src.CompositionTarget.TransformToDevice
            $tl = $m.Transform((New-Object System.Windows.Point($l, $t)))
            $br = $m.Transform((New-Object System.Windows.Point(($l + $w), ($t + $h))))
            return @{
                Left   = [int][Math]::Floor($tl.X)
                Top    = [int][Math]::Floor($tl.Y)
                Right  = [int][Math]::Ceiling($br.X)
                Bottom = [int][Math]::Ceiling($br.Y)
            }
        }
        return @{
            Left   = [int][Math]::Floor($l)
            Top    = [int][Math]::Floor($t)
            Right  = [int][Math]::Ceiling($l + $w)
            Bottom = [int][Math]::Ceiling($t + $h)
        }
    }

    function Set-HudOpacity([double]$opacityVal) {
        $clamped = [Math]::Max(0.0, [Math]::Min(1.0, $opacityVal))
        if ([Math]::Abs($window.Opacity - $clamped) -gt 0.005) {
            $window.Opacity = $clamped
        }
        $interactive = ($clamped -gt 0.15)
        if ($window.IsHitTestVisible -ne $interactive) {
            $window.IsHitTestVisible = $interactive
        }
        $nowVis = ($clamped -gt 0.01)
        if ($nowVis -ne $script:isCurrentlyVisible) {
            $script:isCurrentlyVisible = $nowVis
            if ($script:selfHwnd -ne [IntPtr]::Zero) {
                [Win32Hud]::SetClickThrough($script:selfHwnd, (-not $nowVis))
            }
        }
    }

    # ======================= v3.0 Tri-Model usage engine =======================
    $script:hudMode        = "board"     # board = todo card (+usage bar) | usage = always-on usage pill
    $script:usage          = $null
    $script:usageFile      = Join-Path $script:StateDir "usage_snapshot.json"
    $script:plusLockFile   = Join-Path $script:StateDir "codex_plus_lock.json"
    $script:aggregatorFile = Join-Path $PSScriptRoot "usage_aggregator.mjs"
    $script:usageFileTicks = [int64]0
    $script:lastUsageKey   = ""
    $script:lastLayoutKey  = ""
    $script:lastAggSpawn   = [DateTime]::MinValue
    $script:aggProc        = $null
    $script:nodePath       = $null
    $script:nodeResolved   = $false

    function Get-PctValue($v) {
        if ($null -eq $v) { return $null }
        try { return [double]$v } catch { return $null }
    }

    function Format-Pct($v) {
        if ($null -eq $v) { return "--" }
        return [string][int][Math]::Round([double]$v, 0, [MidpointRounding]::AwayFromZero)
    }

    function Format-PctSign($v) {
        if ($null -eq $v) { return "--" }
        return ((Format-Pct $v) + "%")
    }

    function Format-ResetText($iso) {
        if ($null -eq $iso -or "$iso" -eq "") { return "--" }
        try {
            if ($iso -is [DateTime]) {
                $utc = $iso.ToUniversalTime()
            } else {
                $styles = [System.Globalization.DateTimeStyles]::AdjustToUniversal -bor [System.Globalization.DateTimeStyles]::AssumeUniversal
                $utc = [DateTime]::Parse([string]$iso, [System.Globalization.CultureInfo]::InvariantCulture, $styles)
            }
            $inv  = [System.Globalization.CultureInfo]::InvariantCulture
            $loc  = $utc.ToLocalTime()
            $diff = $utc - [DateTime]::UtcNow
            if ($loc.Date -eq [DateTime]::Now.Date) { $when = $loc.ToString("HH:mm", $inv) } else { $when = $loc.ToString("MM-dd HH:mm", $inv) }
            if ($diff.TotalSeconds -le 0) { return ($when + " (due)") }
            if ($diff.TotalHours -ge 24) {
                $rel = ("{0}d{1}h" -f [int][Math]::Floor($diff.TotalDays), $diff.Hours)
            } elseif ($diff.TotalMinutes -ge 60) {
                $rel = ("{0}h{1:00}m" -f [int][Math]::Floor($diff.TotalHours), $diff.Minutes)
            } else {
                $rel = ("{0}m" -f [int][Math]::Ceiling($diff.TotalMinutes))
            }
            return ($when + " (+" + $rel + ")")
        } catch { return "--" }
    }

    function Get-GeminiColor($g) {
        if ($null -eq $g) { return "#7C9BB3" }
        if ($g -lt 10) { return "#B87378" }
        if ($g -lt 20) { return "#B59A6B" }
        return "#7C9BB3"
    }

    function Get-ModeLabel([string]$mode) {
        switch ($mode) {
            "green_tri_full"        { return "3-Model Full" }
            "yellow_codex_throttled" { return "Codex Throttled" }
            "red_codex_protected"   { return "Codex Protected" }
            "blue_gemini_protected" { return "Gemini Protected" }
            default                 { if ($mode) { return $mode } else { return "--" } }
        }
    }

    function Set-Capsule($cap, $txt, [string]$text, [string]$dotHex) {
        $txt.Inlines.Clear()
        $rDot = New-Object System.Windows.Documents.Run
        $rDot.Text = ([string][char]0x2022) + " "
        $rDot.Foreground = Get-Brush $dotHex
        $rVal = New-Object System.Windows.Documents.Run
        $rVal.Text = $text
        $rVal.Foreground = Get-Brush "#A1A1AA"
        $txt.Inlines.Add($rDot)
        $txt.Inlines.Add($rVal)
        $cap.Background = Get-Brush "#18181C"
        $cap.BorderBrush = Get-Brush "#26262C"
    }

    function Set-Inlines($tb, $segs) {
        $tb.Inlines.Clear()
        foreach ($sg in $segs) {
            $r = New-Object System.Windows.Documents.Run
            $r.Text = [string]$sg.t
            $r.Foreground = Get-Brush ([string]$sg.c)
            $tb.Inlines.Add($r)
        }
    }

    function Resolve-NodePath {
        if ($script:nodeResolved) { return $script:nodePath }
        $script:nodeResolved = $true
        try {
            $cmd = Get-Command node -CommandType Application -ErrorAction Stop | Select-Object -First 1
            $script:nodePath = $cmd.Source
        } catch { $script:nodePath = $null }
        return $script:nodePath
    }

    # Fire-and-forget fallback refresh (max once / 45s, never blocks the UI thread)
    function Start-UsageAggregatorAsync {
        try {
            if (-not (Test-Path $script:aggregatorFile)) { return }
            $nowU = [DateTime]::UtcNow
            if ($null -ne $script:aggProc) {
                $alive = $false
                try { $alive = (-not $script:aggProc.HasExited) } catch {}
                if ($alive) {
                    if (($nowU - $script:lastAggSpawn).TotalSeconds -gt 90) { try { $script:aggProc.Kill() } catch {} }
                    return
                }
                try { $script:aggProc.Dispose() } catch {}
                $script:aggProc = $null
            }
            if (($script:lastAggSpawn -ne [DateTime]::MinValue) -and (($nowU - $script:lastAggSpawn).TotalSeconds -lt 45)) { return }
            $node = Resolve-NodePath
            if (-not $node) { return }
            $script:lastAggSpawn = $nowU
            $psi = New-Object System.Diagnostics.ProcessStartInfo
            $psi.FileName = $node
            $psi.Arguments = "`"" + $script:aggregatorFile + "`""
            $psi.WorkingDirectory = Split-Path -Parent $script:aggregatorFile
            $psi.UseShellExecute = $false
            $psi.CreateNoWindow = $true
            $script:aggProc = [System.Diagnostics.Process]::Start($psi)
        } catch {}
    }

    function Read-JsonShared([string]$path) {
        $fs = [System.IO.File]::Open($path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
        try {
            $sr = New-Object System.IO.StreamReader($fs, [System.Text.Encoding]::UTF8)
            $raw = $sr.ReadToEnd()
        } finally { $fs.Close() }
        if ([string]::IsNullOrWhiteSpace($raw)) { return $null }
        return ($raw | ConvertFrom-Json)
    }

    # Throttled by caller (every 8 ticks = 2s). Re-parses the snapshot only when its mtime changed.
    function Update-UsageData {
        $snapMt = [DateTime]::MinValue
        try {
            if (Test-Path $script:usageFile) {
                $fi = Get-Item $script:usageFile
                $snapMt = $fi.LastWriteTimeUtc
                if (($fi.LastWriteTimeUtc.Ticks -ne $script:usageFileTicks) -or ($null -eq $script:usage)) {
                    $j = Read-JsonShared $script:usageFile
                    if ($null -ne $j) {
                        $pools = $j.antigravity.pools
                        $q     = $j.codex.quotas
                        $lock  = $j.codex.plusLock
                        $script:usage = @{
                            G           = (Get-PctValue $pools.gemini.remainingPercent)
                            GReset      = $pools.gemini.resetTime
                            C           = (Get-PctValue $pools.claude.remainingPercent)
                            CReset      = $pools.claude.resetTime
                            X5          = (Get-PctValue $q.window5h.remainingPercent)
                            X5Reset     = $q.window5h.resetsAtIso
                            X7          = (Get-PctValue $q.window7d.remainingPercent)
                            X7Reset     = $q.window7d.resetsAtIso
                            Model       = [string]$j.codex.activeModel
                            Effort      = [string]$j.codex.reasoningEffort
                            Plan        = [string]$j.codex.planType
                            LockEnabled = ($null -ne $lock -and $lock.enabled -eq $true)
                            LockAllowed = ($null -ne $lock -and $lock.allowedToRun -ne $false)
                            Mode        = [string]$j.orchestra.mode
                        }
                        $script:usageFileTicks = $fi.LastWriteTimeUtc.Ticks
                    }
                }
            }
        } catch {}

        # alwaysShowUsageBar: hud_prefs.json first, then codex_plus_lock.json (alwaysShowHudUsage), default true
        try {
            $show = $null
            if (Test-Path $uiPrefFile) {
                $pj = Read-JsonShared $uiPrefFile
                if ($null -ne $pj -and $null -ne $pj.alwaysShowUsageBar) { $show = [bool]$pj.alwaysShowUsageBar }
            }
            if ($null -eq $show -and (Test-Path $script:plusLockFile)) {
                $lj = Read-JsonShared $script:plusLockFile
                if ($null -ne $lj -and $null -ne $lj.alwaysShowHudUsage) { $show = [bool]$lj.alwaysShowHudUsage }
            }
            if ($null -eq $show) { $show = $true }
            $script:alwaysShowUsageBar = $show
        } catch {}

        # Stale / missing snapshot -> background aggregator fallback (non-blocking, <= once per 45s)
        try {
            if (($snapMt -eq [DateTime]::MinValue) -or (([DateTime]::UtcNow - $snapMt).TotalSeconds -gt 60)) {
                Start-UsageAggregatorAsync
            }
        } catch {}
    }

    function Render-Usage {
        $u = $script:usage
        if ($null -eq $u) { return }

        $gS  = Format-PctSign $u.G
        $cS  = Format-PctSign $u.C
        $x5S = Format-PctSign $u.X5
        $x7S = Format-PctSign $u.X7
        $gHex = Get-GeminiColor $u.G

        if (-not $u.LockEnabled)     { $plusTxt = "OFF";   $plusHex = "#B59A6B" }
        elseif (-not $u.LockAllowed) { $plusTxt = "BLOCK"; $plusHex = "#B87378" }
        else                         { $plusTxt = "Plus";  $plusHex = "#6D9E88" }

        $modelTxt = if ($u.Model) { $u.Model } else { "--" }
        if ($u.Effort) { $modelTxt = $modelTxt + " (" + $u.Effort + ")" }
        $modeLbl = Get-ModeLabel $u.Mode
        $detail  = "Codex: " + $modelTxt + $STR_SEP + $modeLbl

        if (-not $u.LockEnabled)     { $lockLine = "Triple-Lock " + $CN_LOCKOFF }
        elseif (-not $u.LockAllowed) { $lockLine = "Triple-Lock BLOCKED (Codex run paused)" }
        else                         { $lockLine = "Triple-Lock " + $CN_LOCKON + " (0 API " + $CN_NOCHARGE + ")" }

        $tip = "Gemini 4: " + $gS + " " + $CN_LEFT + " | " + $CN_RESET + " " + (Format-ResetText $u.GReset) + "`n" +
               "Claude 5.5: " + $cS + " " + $CN_LEFT + " | " + $CN_RESET + " " + (Format-ResetText $u.CReset) + "`n" +
               "Codex Plus: " + $modelTxt + "`n" +
               "  5h: " + $x5S + " " + $CN_LEFT + " | " + $CN_RESET + " " + (Format-ResetText $u.X5Reset) + "`n" +
               "  7d: " + $x7S + " " + $CN_LEFT + " | " + $CN_RESET + " " + (Format-ResetText $u.X7Reset) + "`n" +
               $lockLine

        $capGTxt = if ($null -eq $u.G) { "G4 --" } else { "G4 " + $gS }
        $capCTxt = if ($null -eq $u.C) { "Claude --" } else { "Claude " + $cS }
        $capXTxt = "Codex " + $x5S + "/" + $x7S
        $miniG   = "G" + (Format-Pct $u.G)
        $miniC   = "C" + (Format-Pct $u.C)
        $miniX   = "X" + $x5S

        $key = $tip + "#" + $detail + "#" + $capGTxt + $capCTxt + $capXTxt + $plusTxt + $gHex + $miniG + $miniC + $miniX
        if ($key -eq $script:lastUsageKey) { return }
        $script:lastUsageKey = $key

        Set-Capsule $capG $txtCapG $capGTxt $gHex
        Set-Capsule $capC $txtCapC $capCTxt "#B59A6B"
        Set-Capsule $capX $txtCapX $capXTxt "#6D9E88"
        Set-Capsule $capPlus $txtCapPlus $plusTxt $plusHex

        $dotChr = ([string][char]0x2022) + " "
        $spSeg  = @{ t = "   "; c = "#52525B" }
        $txtMuted = "#9A9AA4"
        $cShort = if ($null -eq $u.C) { "C5.5 --" } else { "C5.5 " + $cS }
        $xShort = "Codex " + $x5S
        Set-Inlines $txtUsagePill @(
            @{ t = $dotChr; c = $gHex },      @{ t = $capGTxt; c = $txtMuted }, $spSeg,
            @{ t = $dotChr; c = "#B59A6B" },  @{ t = $cShort;  c = $txtMuted }, $spSeg,
            @{ t = $dotChr; c = $plusHex },   @{ t = $xShort;  c = $txtMuted }
        )
        Set-Inlines $txtMiniUsage @(
            @{ t = "| "; c = "#52525B" },
            @{ t = $miniG + " "; c = $txtMuted },
            @{ t = $miniC + " "; c = $txtMuted },
            @{ t = $miniX; c = $txtMuted }
        )

        $txtDetailRow.Text = $detail
        $txtUsageCard.Text = $tip
        $usageBar.ToolTip  = $tip
        $usagePill.ToolTip = $tip
        [System.Windows.Controls.ToolTipService]::SetShowDuration($usageBar, 30000)
        [System.Windows.Controls.ToolTipService]::SetShowDuration($usagePill, 30000)
    }

    function Apply-CollapseMode {
        $hasUsage = ($null -ne $script:usage)
        $layoutKey = [string]$script:hudMode + "|" + [string]$script:isCollapsed + "|" + [string]$script:usageExpanded + "|" + [string]$script:showDetailRow + "|" + [string]$hasUsage
        if ($layoutKey -eq $script:lastLayoutKey) { return }
        $script:lastLayoutKey = $layoutKey

        if ($script:hudMode -eq "usage") {
            # Usage-only state (when this conversation has no active Todo List)
            if ($script:usageExpanded) {
                $cardBorder.Background  = Get-Brush "#EB141418"
                $cardBorder.BorderBrush = Get-Brush "#26262C"
                $cardBorder.CornerRadius = New-Object System.Windows.CornerRadius(12)
            } else {
                $cardBorder.Background  = Get-Brush "#38121216"
                $cardBorder.BorderBrush = Get-Brush "#14FFFFFF"
                $cardBorder.CornerRadius = New-Object System.Windows.CornerRadius(8)
            }
            $quotaTodoDivider.Visibility = "Collapsed"
            $headerBar.Visibility        = "Collapsed"
            $headerDivider.Visibility    = "Collapsed"
            $itemsScroller.Visibility    = "Collapsed"
            $txtMiniUsage.Visibility     = "Collapsed"
            $usagePill.Visibility        = "Visible"
            $txtUsagePillChev.Text       = if ($script:usageExpanded) { $STR_CHEV_D } else { $STR_CHEV_R }
            $vis = if ($script:usageExpanded -and $hasUsage) { "Visible" } else { "Collapsed" }
            $usageBar.Visibility         = $vis
            $txtUsageCard.Visibility     = $vis
            $usageDetailRow.Visibility   = if ($vis -eq "Visible" -and $script:showDetailRow) { "Visible" } else { "Collapsed" }
        } else {
            # Pure Overview-matched Todo List ONLY (chat-window quota display removed; managed in Models & Usage panel)
            $cardBorder.Background       = Get-Brush "#131317"
            $cardBorder.BorderBrush      = Get-Brush "#212125"
            $cardBorder.CornerRadius     = New-Object System.Windows.CornerRadius(11)
            $txtMiniUsage.Visibility     = "Collapsed"
            $usagePill.Visibility        = "Collapsed"
            $usageBar.Visibility         = "Collapsed"
            $txtUsageCard.Visibility     = "Collapsed"
            $usageDetailRow.Visibility   = "Collapsed"
            $quotaTodoDivider.Visibility = "Collapsed"

            $headerBar.Visibility = "Visible"
            if ($script:isCollapsed) {
                $headerDivider.Visibility    = "Collapsed"
                $itemsScroller.Visibility    = "Collapsed"
                $chevronExpanded.Visibility  = "Collapsed"
                $chevronCollapsed.Visibility = "Visible"
                $headerBar.CornerRadius      = New-Object System.Windows.CornerRadius(11)
            } else {
                $headerBar.CornerRadius      = New-Object System.Windows.CornerRadius(11, 11, 0, 0)
                $headerDivider.Visibility    = "Visible"
                $itemsScroller.Visibility    = "Visible"
                $chevronCollapsed.Visibility = "Collapsed"
                $chevronExpanded.Visibility  = "Visible"
            }
        }
        $window.UpdateLayout()
    }

    $script:isUsageHovered = $false
    $cardBorder.Add_MouseEnter({
        $script:isUsageHovered = $true
        if ($script:hudMode -eq "usage") {
            $cardBorder.Background  = Get-Brush "#DD141418"
            $cardBorder.BorderBrush = Get-Brush "#2AFFFFFF"
            Set-HudOpacity 0.96
        }
    })
    $cardBorder.Add_MouseLeave({
        $script:isUsageHovered = $false
        if ($script:hudMode -eq "usage" -and (-not $script:usageExpanded)) {
            $cardBorder.Background  = Get-Brush "#38121216"
            $cardBorder.BorderBrush = Get-Brush "#14FFFFFF"
            Set-HudOpacity 0.42
        }
    })
    $usagePill.Add_MouseEnter({ $usagePill.Background = Get-Brush "#12FFFFFF" })
    $usagePill.Add_MouseLeave({ $usagePill.Background = Get-Brush "Transparent" })
    $usagePill.Add_MouseRightButtonUp({
        param($s, $e)
        $e.Handled = $true
        $script:alwaysShowUsageBar = $false
        $script:usageExpanded = $false
        Save-Prefs
        Set-HudOpacity 0.0
    })
    $usagePill.Add_MouseLeftButtonDown({
        param($s, $e)
        $e.Handled = $true
        $script:usageExpanded = -not $script:usageExpanded
        Save-Prefs
        Apply-CollapseMode
        Update-DockPosition
    })
    $usageBar.Add_MouseLeftButtonDown({
        param($s, $e)
        $e.Handled = $true
        $script:showDetailRow = -not $script:showDetailRow
        Save-Prefs
        Apply-CollapseMode
        Update-DockPosition
    })

    $headerBar.Add_MouseEnter({
        $headerBar.Background = Get-Brush "#17171C"
    })
    $headerBar.Add_MouseLeave({
        $headerBar.Background = Get-Brush "Transparent"
    })
    $headerBar.Add_MouseLeftButtonDown({
        param($s, $e)
        $e.Handled = $true
        $script:isCollapsed = -not $script:isCollapsed
        Save-Prefs
        Apply-CollapseMode
        Update-DockPosition
    })

    function Normalize-WinTitle([string]$t) {
        if ([string]::IsNullOrWhiteSpace($t)) { return "" }
        $s = $t.Trim()
        # Remove trailing "..." or unicode ellipsis U+2026
        $s = [regex]::Replace($s, '(\.{3}|\u2026)+$', '').Trim()
        $s = [regex]::Replace($s, '\s+', ' ')
        if ($s.Length -gt 18) { $s = $s.Substring(0, 18).TrimEnd() }
        return $s.ToLowerInvariant()
    }

    function Test-WinTitleMatch([string]$curNorm, [string]$boardTitleRaw) {
        $brdNorm = Normalize-WinTitle $boardTitleRaw
        if ([string]::IsNullOrEmpty($curNorm) -or [string]::IsNullOrEmpty($brdNorm)) { return $false }
        if ($curNorm -eq $brdNorm) { return $true }
        $minLen = [Math]::Min($curNorm.Length, $brdNorm.Length)
        if ($minLen -ge 4) {
            return ($curNorm.StartsWith($brdNorm) -or $brdNorm.StartsWith($curNorm))
        }
        return $false
    }

    function Get-WindowAiKind([IntPtr]$hwnd) {
        if ($hwnd -eq [IntPtr]::Zero) { return $null }
        $pidOut = [uint32]0
        [Win32Hud]::GetWindowThreadProcessId($hwnd, [ref]$pidOut) | Out-Null
        if ($pidOut -eq $PID) { return "self" }
        try {
            $proc = Get-Process -Id $pidOut -ErrorAction Stop
            $pName = $proc.ProcessName
            if ($pName -ieq 'Antigravity') { return "antigravity" }
            if ($pName -imatch '^(Codex|OpenAI\.Codex)$') { return "codex" }
            $title = [Win32Hud]::GetTitle($hwnd)
            if ($pName -ieq 'ApplicationFrameHost' -and $title -imatch '\bCodex\b') { return "codex" }
            if ($pName -imatch '^(WindowsTerminal|powershell|pwsh)$') {
                if ($title -imatch '^(Codex|OpenAI Codex)') { return "codex" }
                if ($title -imatch '^(Antigravity|agy\b)')   { return "antigravity" }
            }
        } catch {}
        return $null
    }

    function Find-ForegroundAiInfo {
        $fg = [Win32Hud]::GetForegroundWindow()
        $kind = Get-WindowAiKind $fg
        if ($kind -eq "self") {
            $hw = $script:cachedHostHwnd
            $wt = if ($hw -ne [IntPtr]::Zero) { [Win32Hud]::GetTitle($hw) } else { "" }
            return @{ Visible = $true; Kind = $script:activeClient; Hwnd = $hw; WinTitle = $wt }
        }
        if ($kind -eq "antigravity" -or $kind -eq "codex") {
            $script:activeClient = $kind
            $script:cachedHostHwnd = $fg
            $wt = [Win32Hud]::GetTitle($fg)
            return @{ Visible = $true; Kind = $kind; Hwnd = $fg; WinTitle = $wt }
        }
        return @{ Visible = $false; Kind = $script:activeClient; Hwnd = $script:cachedHostHwnd; WinTitle = "" }
    }

    $script:agAppDataDir = Join-Path $HOME ".gemini\antigravity"
    $script:convMetaCache = @{}

    function Get-LiveAntigravityConvMeta([string]$convId) {
        if ([string]::IsNullOrWhiteSpace($convId)) { return $null }
        $nowU = [DateTime]::UtcNow
        $pbPath = Join-Path $script:agAppDataDir ("annotations\" + $convId + ".pbtxt")
        $txPath = Join-Path $script:agAppDataDir ("brain\" + $convId + "\.system_generated\logs\transcript.jsonl")

        $pbTicks = [int64]0
        if (Test-Path $pbPath) {
            try { $pbTicks = (Get-Item $pbPath).LastWriteTimeUtc.Ticks } catch {}
        }

        if ($script:convMetaCache.ContainsKey($convId)) {
            $c = $script:convMetaCache[$convId]
            if ($pbTicks -gt 0 -and $c.PbTicks -eq $pbTicks) {
                return $c
            }
            if ($pbTicks -eq 0 -and (($nowU - $c.CheckedAt).TotalMilliseconds -lt 1500)) {
                return $c
            }
        }

        $title = ""
        $isSub = $false
        $isHeadlessSub = $false

        if ($pbTicks -gt 0) {
            try {
                $rawPb = [System.IO.File]::ReadAllText($pbPath, [System.Text.Encoding]::UTF8)
                $m = [regex]::Match($rawPb, '\btitle\s*:\s*"((?:\\.|[^"\\])*)"')
                if ($m.Success) {
                    $title = $m.Groups[1].Value -replace '\\"', '"' -replace '\\\\', '\'
                    $title = ($title -replace '\s+', ' ').Trim()
                }
                if ($rawPb -imatch 'tags\s*:\s*"peer-subagent"|tags\s*:\s*"parent:|conversation_group_id\s*:\s*"subagents-') {
                    $isSub = $true
                }
            } catch {}
        } elseif (Test-Path $txPath) {
            try {
                $fsTx = [System.IO.File]::Open($txPath, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
                try {
                    $buf = New-Object byte[] 1536
                    $n = $fsTx.Read($buf, 0, 1536)
                    if ($n -gt 0) {
                        $head = [System.Text.Encoding]::UTF8.GetString($buf, 0, $n)
                        if ($head -match '"step_index"\s*:\s*0\b[\s\S]*?"source"\s*:\s*"SYSTEM"\s*,\s*"type"\s*:\s*"SYSTEM_MESSAGE"') {
                            $isSub = $true
                            $isHeadlessSub = $true
                        }
                    }
                } finally {
                    $fsTx.Close()
                }
            } catch {}
        }

        $meta = @{
            Title         = $title
            IsSubagent    = $isSub
            IsHeadlessSub = $isHeadlessSub
            PbTicks       = $pbTicks
            TxPath        = $txPath
            CheckedAt     = $nowU
        }
        $script:convMetaCache[$convId] = $meta
        return $meta
    }

    function Test-BoardStaleZombie($board, $meta, [int64]$nowMs) {
        if ($board.allDone -eq $true) { return $false }
        $bUpdated = if ($null -ne $board.updatedAt) { [int64]$board.updatedAt } else { [int64]0 }
        if ($bUpdated -le 0) { return $false }
        $ageMs = $nowMs - $bUpdated
        # Never hide actively running turns (< 3 min since last step update)
        if ($ageMs -lt 180000) { return $false }
        # If board hasn't ticked in > 15 min, check whether transcript is completely idle (> 2 min untouched)
        if ($ageMs -gt 900000) {
            if ($null -ne $meta -and $meta.TxPath -and (Test-Path $meta.TxPath)) {
                try {
                    $txAgeSec = ([DateTime]::UtcNow - (Get-Item $meta.TxPath).LastWriteTimeUtc).TotalSeconds
                    if ($txAgeSec -gt 120) { return $true }
                } catch { return $true }
            } else {
                return $true
            }
        }
        return $false
    }

    function Get-BoardForWindow($fgInfo) {
        if (-not $fgInfo.Visible) { return $null }
        if (-not (Test-Path $boardsFile)) { return $null }

        $client = [string]$fgInfo.Kind
        $curNorm = Normalize-WinTitle ([string]$fgInfo.WinTitle)
        $nowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()

        try {
            $fs = [System.IO.File]::Open($boardsFile, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
            try {
                $sr = New-Object System.IO.StreamReader($fs, [System.Text.Encoding]::UTF8)
                $rawJson = $sr.ReadToEnd()
            } finally {
                $fs.Close()
            }
            if ([string]::IsNullOrWhiteSpace($rawJson)) { return $null }
            # Strip index maps before PS5.1 ConvertFrom-Json so mixed-case title keys can NEVER trigger DuplicateKeysInJsonString!
            $safeJson = [regex]::Replace($rawJson, '"(byWindowTitle|byConversation|byConversationId)"\s*:\s*\{[^{}]*\}', '"$1":{}')
            $store = $safeJson | ConvertFrom-Json
            if ($null -eq $store -or $null -eq $store.boards) { return $null }

            $matchedBoards = @()
            $brandNewUntitleBoards = @()
            $fgMatchesKnownOtherConv = $false

            foreach ($prop in $store.boards.PSObject.Properties) {
                $b = $prop.Value
                if ($null -eq $b) { continue }
                $bClient = if ($b.client) { [string]$b.client } else { "antigravity" }
                if ($bClient -ne $client) { continue }
                if ($b.dismissed -eq $true) { continue }
                if (-not $b.steps -or $b.steps.Count -eq 0) { continue }

                $bUpdated = if ($null -ne $b.updatedAt) { [int64]$b.updatedAt } else { [int64]0 }
                $bConvId = if ($null -ne $b.conversationId) { [string]$b.conversationId } else { "" }
                $effectiveWinTitle = if ($null -ne $b.windowTitle) { [string]$b.windowTitle } else { "" }
                $meta = $null

                if ($client -eq "antigravity" -and (-not [string]::IsNullOrWhiteSpace($bConvId))) {
                    $meta = Get-LiveAntigravityConvMeta $bConvId
                    if ($null -ne $meta) {
                        # Headless native invoke_subagent sessions have NO UI window -- NEVER bleed onto any user window!
                        if ($meta.IsHeadlessSub) { continue }
                        if (($b.isSubagent -eq $true -or $meta.IsSubagent) -and (-not ([string]$fgInfo.WinTitle).TrimStart().StartsWith("["))) {
                            continue
                        }
                        # Authoritative .pbtxt title ALWAYS overrides stale/wrong/stolen board.windowTitle!
                        if (-not [string]::IsNullOrWhiteSpace($meta.Title)) {
                            $effectiveWinTitle = $meta.Title
                        } else {
                            # Brand-new Turn-1 conversation before .pbtxt is written: do NOT trust stolen windowTitle
                            $effectiveWinTitle = ""
                        }
                    }
                } elseif ($b.isSubagent -eq $true -and (-not ([string]$fgInfo.WinTitle).TrimStart().StartsWith("["))) {
                    continue
                }

                if (Test-BoardStaleZombie $b $meta $nowMs) { continue }

                if (-not [string]::IsNullOrWhiteSpace($effectiveWinTitle)) {
                    if (Test-WinTitleMatch $curNorm $effectiveWinTitle) {
                        $matchedBoards += $b
                    }
                } elseif ($client -eq "antigravity" -and (-not [string]::IsNullOrWhiteSpace($bConvId))) {
                    # Turn-1 grace window (<= 20s old, before .pbtxt title arrives)
                    if (($nowMs - $bUpdated) -le 20000 -and $b.allDone -ne $true) {
                        $brandNewUntitleBoards += $b
                    }
                } elseif ($client -eq "codex") {
                    if (($nowMs - $bUpdated) -le 300000) {
                        $brandNewUntitleBoards += $b
                    }
                }
            }

            if ($matchedBoards.Count -gt 0) {
                $picked = $matchedBoards | Sort-Object -Property updatedAt -Descending | Select-Object -First 1
                return $picked
            }

            # For a brand-new Turn-1 Antigravity conversation (0..20s before .pbtxt title is generated),
            # ONLY display if the foreground window is NOT an already-titled other conversation!
            if ($brandNewUntitleBoards.Count -gt 0) {
                if ($client -eq "antigravity") {
                    $annDir = Join-Path $script:agAppDataDir "annotations"
                    if ((-not [string]::IsNullOrEmpty($curNorm)) -and (Test-Path $annDir)) {
                        foreach ($pbf in (Get-ChildItem $annDir -Filter "*.pbtxt" -ErrorAction SilentlyContinue)) {
                            $cidCheck = [System.IO.Path]::GetFileNameWithoutExtension($pbf.Name)
                            $mCheck = Get-LiveAntigravityConvMeta $cidCheck
                            if ($null -ne $mCheck -and (-not [string]::IsNullOrWhiteSpace($mCheck.Title))) {
                                if (Test-WinTitleMatch $curNorm $mCheck.Title) {
                                    $fgMatchesKnownOtherConv = $true
                                    break
                                }
                            }
                        }
                    }
                }
                if (-not $fgMatchesKnownOtherConv) {
                    return ($brandNewUntitleBoards | Sort-Object -Property updatedAt -Descending | Select-Object -First 1)
                }
            }
        } catch {}
        return $null
    }

    function Get-BoardCompletionInfo($board) {
        $steps = @($board.steps)
        $total = $steps.Count
        $done = @($steps | Where-Object { $_.status -eq 'done' -or $_.status -eq 'completed' }).Count
        $skipped = @($steps | Where-Object { $_.status -eq 'skipped' }).Count
        $allDone = ($total -gt 0) -and (($done + $skipped) -eq $total)

        $bid = [string]$board.boardId
        if (-not $bid) { $bid = [string]$board.title }
        $nowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
        $updatedMs = if ($null -ne $board.updatedAt) { [int64]$board.updatedAt } else { $nowMs }

        $targetOpacity = 1.0
        $isExpired = $false
        $isFading = $false

        if ($allDone) {
            $completedAtMs = [int64]0
            if ($null -ne $board.completedAt -and [int64]$board.completedAt -gt 0) {
                $completedAtMs = [int64]$board.completedAt
            } elseif ($script:localCompletedMap.ContainsKey($bid)) {
                $completedAtMs = [int64]$script:localCompletedMap[$bid]
            } else {
                if ($script:seenBoardIds.ContainsKey($bid) -or (($nowMs - $updatedMs) -le 5000)) {
                    $completedAtMs = $nowMs
                } else {
                    # Already completed long before HUD started; avoid flashing stale board
                    $completedAtMs = $updatedMs
                }
                $script:localCompletedMap[$bid] = $completedAtMs
            }

            $elapsed = $nowMs - $completedAtMs
            if ($elapsed -lt 0) { $elapsed = 0 }

            if ($elapsed -le 1500) {
                $targetOpacity = 1.0
            } elseif ($elapsed -lt 1900) {
                $targetOpacity = 1.0 - (([double]$elapsed - 1500.0) / 400.0)
                $isFading = $true
            } else {
                $targetOpacity = 0.0
                $isExpired = $true
            }
        } else {
            $script:seenBoardIds[$bid] = $true
            if ($script:localCompletedMap.ContainsKey($bid)) {
                $script:localCompletedMap.Remove($bid)
            }
        }

        return @{
            Total         = $total
            Done          = $done
            Skipped       = $skipped
            AllDone       = $allDone
            TargetOpacity = $targetOpacity
            IsExpired     = $isExpired
            IsFading      = $isFading
        }
    }

    function Render-BoardContent($board, $comp) {
        $hashObj = @{
            boardId = [string]$board.boardId
            title   = [string]$board.title
            steps   = @($board.steps)
            allDone = $comp.AllDone
        }
        $hash = ($hashObj | ConvertTo-Json -Depth 5 -Compress)
        if ($hash -eq $script:lastRenderHash) { return }
        $script:lastRenderHash = $hash

        if ($board.title) {
            $headerBar.ToolTip = [string]$board.title
        } else {
            $headerBar.ToolTip = $null
        }

        $done = $comp.Done
        $total = $comp.Total
        $txtCount.Text = if ($comp.AllDone) { "$STR_CHECK $done/$total" } else { "$done/$total" }

        $itemsHost.Children.Clear()
        foreach ($s in @($board.steps)) {
            $st = [string]$s.status
            if ($st -eq 'completed') { $st = 'done' }
            $titleStr = [string]($s.title)

            $rowBorder = New-Object System.Windows.Controls.Border
            $rowBorder.Margin = New-Object System.Windows.Thickness(6, 1, 6, 1)
            $rowBorder.CornerRadius = New-Object System.Windows.CornerRadius(7)
            $rowBorder.Padding = New-Object System.Windows.Thickness(11, 7.5, 11, 7.5)
            if ($st -eq 'in_progress') {
                $rowBorder.Background = Get-Brush "#1D1D22"
            }

            $grid = New-Object System.Windows.Controls.Grid
            $col0 = New-Object System.Windows.Controls.ColumnDefinition
            $col0.Width = [System.Windows.GridLength]::Auto
            $col1 = New-Object System.Windows.Controls.ColumnDefinition
            $col1.Width = New-Object System.Windows.GridLength(1, [System.Windows.GridUnitType]::Star)
            $grid.ColumnDefinitions.Add($col0)
            $grid.ColumnDefinitions.Add($col1)

            $chk = New-Object System.Windows.Controls.TextBlock
            $chk.Width = 22
            $chk.TextAlignment = "Center"
            $chk.VerticalAlignment = "Center"

            $lbl = New-Object System.Windows.Controls.TextBlock
            $lbl.Text = $titleStr
            $lbl.TextWrapping = "Wrap"
            $lbl.FontFamily = New-Object System.Windows.Media.FontFamily("Segoe UI Variable Text, Noto Sans SC, Microsoft YaHei UI, Segoe UI")
            $lbl.FontSize = 15
            $lbl.LineHeight = 21
            $lbl.VerticalAlignment = "Center"
            [System.Windows.Controls.Grid]::SetColumn($lbl, 1)

            if ($st -eq 'done') {
                $chk.Text = $STR_CHECK
                $chk.FontFamily = New-Object System.Windows.Media.FontFamily("Segoe UI Symbol, Segoe UI")
                $chk.FontSize = 13.5
                $chk.Margin = New-Object System.Windows.Thickness(0, 0, 6, 0)
                $chk.Foreground = Get-Brush "#686870"
                $lbl.Foreground = Get-Brush "#63636B"
                $lbl.TextDecorations = [System.Windows.TextDecorations]::Strikethrough
            } elseif ($st -eq 'in_progress') {
                $chk.Text = $STR_DOT
                $chk.FontSize = 9.5
                $chk.Margin = New-Object System.Windows.Thickness(0, 0, 6, 0)
                $chk.Foreground = Get-Brush "#F4F4F6"
                $lbl.Foreground = Get-Brush "#F4F4F6"
                $lbl.FontWeight = "Medium"
            } elseif ($st -eq 'skipped') {
                $chk.Text = $STR_DASH
                $chk.FontSize = 13
                $chk.Margin = New-Object System.Windows.Thickness(0, 0, 6, 0)
                $chk.Foreground = Get-Brush "#63636B"
                $lbl.Foreground = Get-Brush "#5E5E66"
                $lbl.TextDecorations = [System.Windows.TextDecorations]::Strikethrough
            } elseif ($st -eq 'failed') {
                $chk.Text = "!"
                $chk.FontSize = 13.5
                $chk.FontWeight = "SemiBold"
                $chk.Margin = New-Object System.Windows.Thickness(0, 0, 6, 0)
                $chk.Foreground = Get-Brush "#E06C75"
                $lbl.Foreground = Get-Brush "#E5B8BC"
            } else {
                $chk.Text = $STR_CIRCLE
                $chk.FontSize = 10.5
                $chk.Margin = New-Object System.Windows.Thickness(0, 0, 6, 0)
                $chk.Foreground = Get-Brush "#787882"
                $lbl.Foreground = Get-Brush "#C8C9D2"
            }

            $grid.Children.Add($chk) | Out-Null
            $grid.Children.Add($lbl) | Out-Null
            $rowBorder.Child = $grid
            $itemsHost.Children.Add($rowBorder) | Out-Null
        }

        $window.UpdateLayout()
    }

    function Update-DockPosition($fgInfo) {
        if ($null -eq $fgInfo) { $fgInfo = Find-ForegroundAiInfo }
        if (-not $fgInfo.Visible) { return }

        $hwnd = $fgInfo.Hwnd
        if ($hwnd -ne [IntPtr]::Zero -and -not [Win32Hud]::IsIconic($hwnd)) {
            $rawRect = New-Object Win32Hud+RECT
            if ([Win32Hud]::GetVisibleBounds($hwnd, [ref]$rawRect)) {
                $dip = Convert-RectToDip $rawRect.Left $rawRect.Top $rawRect.Right $rawRect.Bottom

                $targetWidth  = 421.0
                $targetLeft   = $dip.Right - 421.0 - 26.0
                $targetTop    = $dip.Top + 95.0

                if ($fgInfo.Kind -eq "antigravity") {
                    $hostKey = "$($hwnd.ToInt64())|$($rawRect.Left),$($rawRect.Top),$($rawRect.Right),$($rawRect.Bottom)|$(Normalize-WinTitle $fgInfo.WinTitle)"
                    $nowUtc = [DateTime]::UtcNow
                    $needScan = ($hostKey -ne $script:lastOverviewHostKey) -or (($nowUtc - $script:lastOverviewScanAt).TotalMilliseconds -ge 600)

                    if ($needScan) {
                        $hudDev = Convert-WindowDipToDevice
                        $hudVis = ($window.Opacity -gt 0.05)
                        $ov = [Win32Hud]::FindOverviewRect(
                            $rawRect.Left, $rawRect.Top, $rawRect.Right, $rawRect.Bottom,
                            $hudVis, $hudDev.Left, $hudDev.Top, $hudDev.Right, $hudDev.Bottom
                        )
                        $script:cachedOverviewResult = $ov
                        $script:lastOverviewScanAt = $nowUtc
                        $script:lastOverviewHostKey = $hostKey
                    }

                    $ovRes = $script:cachedOverviewResult
                    if ($null -ne $ovRes -and $ovRes.Found) {
                        $ovDip = Convert-RectToDip $ovRes.Left $ovRes.Top $ovRes.Right $ovRes.Bottom
                        $ovW = [Math]::Max(260.0, $ovDip.Right - $ovDip.Left + 1.0)
                        if ($script:hudMode -eq "usage" -and (-not $script:usageExpanded)) {
                            $targetWidth = [Math]::Min($ovW, 290.0)
                            $targetLeft  = $ovDip.Right - $targetWidth + 1.0
                            $targetTop   = $ovDip.Bottom + 8.0
                        } else {
                            $targetWidth = $ovW
                            $targetLeft  = $ovDip.Left
                            $targetTop   = $ovDip.Bottom + 8.0
                        }
                    } elseif ($script:hudMode -eq "usage" -and (-not $script:usageExpanded)) {
                        $targetWidth = 290.0
                        $targetLeft  = $dip.Right - $targetWidth - 26.0
                        $targetTop   = $dip.Top + 95.0
                    }
                } elseif ($script:hudMode -eq "usage" -and (-not $script:usageExpanded)) {
                    $targetWidth = 290.0
                    $targetLeft  = $dip.Right - $targetWidth - 26.0
                    $targetTop   = $dip.Top + 95.0
                }

                if ([Math]::Abs($cardBorder.Width - $targetWidth) -gt 0.5) {
                    $cardBorder.Width = $targetWidth
                    $window.UpdateLayout()
                } elseif ($window.ActualHeight -le 10) {
                    $window.UpdateLayout()
                }

                $h = if ($window.ActualHeight -gt 10) { $window.ActualHeight } else { 80.0 }
                if ($targetLeft -lt ($dip.Left + 8.0)) { $targetLeft = $dip.Right - $targetWidth - 24.0 }
                if (($targetTop + $h) -gt ($dip.Bottom - 8.0)) { $targetTop = [Math]::Max($dip.Top + 56.0, $dip.Bottom - $h - 12.0) }

                if ([Math]::Abs($window.Left - $targetLeft) -gt 0.5) { $window.Left = $targetLeft }
                if ([Math]::Abs($window.Top  - $targetTop)  -gt 0.5) { $window.Top  = $targetTop }
                return
            }
        }

        $wa = [System.Windows.SystemParameters]::WorkArea
        $fbW = if ($script:hudMode -eq "usage") { 340.0 } else { 320.0 }
        if ([Math]::Abs($cardBorder.Width - $fbW) -gt 0.5) {
            $cardBorder.Width = $fbW
            $window.UpdateLayout()
        }
        $window.Left = $wa.Right - $fbW - 24.0
        $window.Top  = $wa.Top + 56.0
    }

    $script:tickCounter = 0
    $script:noHostSince = $null

    $script:wpfApp = [System.Windows.Application]::Current
    if ($null -eq $script:wpfApp) {
        $script:wpfApp = New-Object System.Windows.Application
    }
    $script:wpfApp.ShutdownMode = [System.Windows.ShutdownMode]::OnExplicitShutdown

    function Stop-HudCleanly {
        try { $fadeTimer.Stop() } catch {}
        try { $timer.Stop() } catch {}
        try { $window.Close() } catch {}
        try { $script:mutex.ReleaseMutex(); $script:mutex.Dispose() } catch {}
        try { $script:wpfApp.Shutdown() } catch {}
    }

    function Check-LifecycleGuard {
        try {
            if ((Test-Path $script:stopFlag) -or (-not (Test-Path $script:pluginManifest)) -or ($script:selfScriptPath -and (-not (Test-Path $script:selfScriptPath)))) {
                Stop-HudCleanly
                return $true
            }
            if ($script:bootScriptTicks -gt 0 -and $script:selfScriptPath) {
                $curTicks = (Get-Item $script:selfScriptPath).LastWriteTimeUtc.Ticks
                if ($curTicks -ne $script:bootScriptTicks) {
                    try { $script:mutex.ReleaseMutex(); $script:mutex.Dispose() } catch {}
                    $cmdLine = "powershell.exe -STA -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$($script:selfScriptPath)`" -StateDir `"$($script:StateDir)`""
                    $si = ([wmiclass]"Win32_ProcessStartup").CreateInstance()
                    $si.ShowWindow = [uint16]0
                    ([wmiclass]"Win32_Process").Create($cmdLine, $null, $si) | Out-Null
                    try { $fadeTimer.Stop(); $timer.Stop(); $window.Close(); $script:wpfApp.Shutdown() } catch {}
                    return $true
                }
            }
            $anyHost = Get-Process -Name "Antigravity", "Codex", "OpenAI.Codex", "agy", "codex" -ErrorAction SilentlyContinue
            if ($anyHost) {
                $script:noHostSince = $null
            } else {
                if ($null -eq $script:noHostSince) {
                    $script:noHostSince = [DateTime]::UtcNow
                } elseif (([DateTime]::UtcNow - $script:noHostSince).TotalSeconds -gt 60) {
                    Stop-HudCleanly
                    return $true
                }
            }
        } catch {}
        return $false
    }

    $script:activeFadingBoard = $null

    $fadeTimer = New-Object System.Windows.Threading.DispatcherTimer
    $fadeTimer.Interval = [TimeSpan]::FromMilliseconds(33)
    $fadeTimer.Add_Tick({
        try {
            $b = $script:activeFadingBoard
            if ($null -eq $b) {
                $fadeTimer.Stop()
                return
            }
            $fgInfo = Find-ForegroundAiInfo
            if (-not $fgInfo.Visible) {
                Set-HudOpacity 0.0
                $fadeTimer.Stop()
                return
            }
            $comp = Get-BoardCompletionInfo $b
            Set-HudOpacity $comp.TargetOpacity
            if (-not $comp.IsFading) {
                $fadeTimer.Stop()
            }
        } catch {
            $fadeTimer.Stop()
        }
    })

    function Show-UsageOnlyMode($fgInfo) {
        # Chat-window floating quota display removed per user request; managed in Models & Usage panel.
        Set-HudOpacity 0.0
    }

    function Run-HudTick {
        $fgInfo = Find-ForegroundAiInfo
        if (-not $fgInfo.Visible) {
            $script:activeFadingBoard = $null
            if ($fadeTimer.IsEnabled) { $fadeTimer.Stop() }
            Set-HudOpacity 0.0
            return
        }

        $board = Get-BoardForWindow $fgInfo
        if ($null -eq $board) {
            $script:activeFadingBoard = $null
            if ($fadeTimer.IsEnabled) { $fadeTimer.Stop() }
            Show-UsageOnlyMode $fgInfo
            return
        }

        $comp = Get-BoardCompletionInfo $board
        if ($comp.IsExpired) {
            $script:activeFadingBoard = $null
            if ($fadeTimer.IsEnabled) { $fadeTimer.Stop() }
            Show-UsageOnlyMode $fgInfo
            return
        }

        $script:hudMode = "board"
        Apply-CollapseMode
        Render-BoardContent $board $comp
        Render-Usage
        Update-DockPosition $fgInfo
        Set-HudOpacity $comp.TargetOpacity

        if ($comp.IsFading) {
            $script:activeFadingBoard = $board
            if (-not $fadeTimer.IsEnabled) { $fadeTimer.Start() }
        } else {
            $script:activeFadingBoard = $null
            if ($fadeTimer.IsEnabled) { $fadeTimer.Stop() }
        }
    }

    $window.Add_Loaded({
        try {
            $window.Opacity = 0.0
            Update-UsageData
            Apply-CollapseMode
            Run-HudTick
        } catch {
            $_ | Out-String | Set-Content -Path $script:errLogFile -Encoding UTF8
        }
    })

    $timer = New-Object System.Windows.Threading.DispatcherTimer
    $timer.Interval = [TimeSpan]::FromMilliseconds(250)
    $timer.Add_Tick({
        try {
            $script:tickCounter++
            if (($script:tickCounter % 8) -eq 1) { Update-UsageData }
            if (($script:tickCounter % 8) -eq 0) {
                if (Check-LifecycleGuard) { return }
            }
            Run-HudTick
            if (($script:tickCounter % 10) -eq 1) {
                $usgInfo = if ($null -ne $script:usage) { "g=$($script:usage.G) c=$($script:usage.C) x5=$($script:usage.X5) x7=$($script:usage.X7)" } else { "none" }
                $ovInfo = if ($null -ne $script:cachedOverviewResult -and $script:cachedOverviewResult.Found) {
                    "ov=$($script:cachedOverviewResult.Left),$($script:cachedOverviewResult.Bottom),w=$($script:cachedOverviewResult.Width)"
                } else { "ov=none" }
                "alive pid=$PID opacity=$([Math]::Round($window.Opacity,2)) left=$([Math]::Round($window.Left)) top=$([Math]::Round($window.Top)) w=$([Math]::Round($cardBorder.Width)) h=$([Math]::Round($window.ActualHeight)) $ovInfo hud=v3.0 mode=$($script:hudMode) usage=[$usgInfo]" |
                    Set-Content -Path (Join-Path $script:StateDir "hud_heartbeat.txt") -Encoding UTF8
            }
        } catch {
            $_ | Out-String | Set-Content -Path $script:errLogFile -Encoding UTF8
        }
    })
    $timer.Start()

    try {
        $window.Show()
        $script:wpfApp.Run() | Out-Null
    } finally {
        try { $script:mutex.ReleaseMutex(); $script:mutex.Dispose() } catch {}
    }
} catch {
    $_ | Out-String | Set-Content -Path $script:errLogFile -Encoding UTF8
}
