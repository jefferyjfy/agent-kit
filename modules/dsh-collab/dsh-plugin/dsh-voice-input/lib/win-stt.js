import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';

/**
 * Zero-API-Key Local Windows Speech Recognition fallback (`System.Speech.Recognition`).
 * Accepts a 16-bit PCM WAV buffer from the browser's WebAudio recorder when Chrome's
 * Google-backed `webkitSpeechRecognition` hits a `network` error.
 */
export async function transcribeWavLocal(wavBuffer, lang = 'zh-CN') {
  if (!Buffer.isBuffer(wavBuffer) || wavBuffer.length < 128) {
    throw new Error('录音数据过短，未检测到有效音频');
  }
  if (process.platform !== 'win32') {
    throw new Error('本机离线语音转写仅支持 Windows 宿主，请检查浏览器流式语音识别网络连接');
  }

  const tmpWav = path.join(os.tmpdir(), `dsh-voice-${randomUUID()}.wav`);
  fs.writeFileSync(tmpWav, wavBuffer);

  const psScript = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Speech
$wavPath = $env:DSH_VOICE_WAV
$prefLang = $env:DSH_VOICE_LANG
$installed = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers()
if (-not $installed -or $installed.Count -eq 0) {
  Write-Error "NO_INSTALLED_RECOGNIZER"
  exit 2
}
$chosen = $installed | Where-Object { $_.Culture.Name -eq $prefLang } | Select-Object -First 1
if (-not $chosen) {
  $prefix = ($prefLang -split '-')[0]
  $chosen = $installed | Where-Object { $_.Culture.TwoLetterISOLanguageName -eq $prefix } | Select-Object -First 1
}
if (-not $chosen) { $chosen = $installed[0] }
$engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine($chosen.Id)
try {
  $engine.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
  $engine.SetInputToWaveFile($wavPath)
  $sb = New-Object System.Text.StringBuilder
  while ($true) {
    try {
      $res = $engine.Recognize()
    } catch [System.InvalidOperationException] {
      break
    }
    if ($null -eq $res) { break }
    if ($res.Text) { [void]$sb.Append($res.Text) }
  }
  $out = @{ ok = $true; text = $sb.ToString().Trim(); culture = $chosen.Culture.Name } | ConvertTo-Json -Compress
  Write-Output $out
} finally {
  $engine.Dispose()
}
`;

  try {
    const result = await new Promise((resolve, reject) => {
      const child = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
        {
          env: {
            ...process.env,
            DSH_VOICE_WAV: tmpWav,
            DSH_VOICE_LANG: String(lang || 'zh-CN'),
          },
          windowsHide: true,
        }
      );

      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => {
        try {
          child.kill();
        } catch {}
        reject(new Error('本机语音识别超时'));
      }, 20000);

      child.stdout.on('data', (d) => {
        stdout += d.toString('utf8');
      });
      child.stderr.on('data', (d) => {
        stderr += d.toString('utf8');
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code !== 0) {
          reject(new Error(stderr.trim() || `PowerShell Speech exited with ${code}`));
          return;
        }
        try {
          const line = stdout
            .trim()
            .split(/\r?\n/)
            .reverse()
            .find((l) => l.trim().startsWith('{'));
          const parsed = JSON.parse(line || '{}');
          resolve(parsed);
        } catch (e) {
          reject(new Error(`解析识别结果失败: ${e.message}`));
        }
      });
    });
    return result;
  } finally {
    try {
      fs.unlinkSync(tmpWav);
    } catch {}
  }
}

/**
 * Offline Windows SAPI Neural/Desktop TTS WAV fallback when Edge online TTS is unreachable or 403.
 */
export async function synthesizeWavLocal(text, voiceHint = 'zh-CN') {
  if (process.platform !== 'win32') {
    throw new Error('Windows local TTS unavailable on non-win32');
  }
  const tmpWav = path.join(os.tmpdir(), `dsh-tts-${randomUUID()}.wav`);
  const isEn = String(voiceHint || '').toLowerCase().startsWith('en-');

  const psScript = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
  $targetCulture = if ($env:DSH_TTS_EN -eq '1') { 'en-' } else { 'zh-' }
  $voices = $synth.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name.ToLower().StartsWith($targetCulture) }
  if ($voices -and $voices.Count -gt 0) {
    $synth.SelectVoice($voices[0].VoiceInfo.Name)
  }
  $synth.SetOutputToWaveFile($env:DSH_TTS_WAV)
  $synth.Speak($env:DSH_TTS_TEXT)
} finally {
  $synth.Dispose()
}
`;

  try {
    await new Promise((resolve, reject) => {
      const child = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
        {
          env: {
            ...process.env,
            DSH_TTS_WAV: tmpWav,
            DSH_TTS_TEXT: String(text || '').slice(0, 4000),
            DSH_TTS_EN: isEn ? '1' : '0',
          },
          windowsHide: true,
        }
      );
      let stderr = '';
      const timer = setTimeout(() => {
        try {
          child.kill();
        } catch {}
        reject(new Error('Local TTS timeout'));
      }, 25000);
      child.stderr.on('data', (d) => {
        stderr += d.toString('utf8');
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code !== 0) reject(new Error(stderr.trim() || `Local TTS exit ${code}`));
        else resolve();
      });
    });
    return fs.readFileSync(tmpWav);
  } finally {
    try {
      fs.unlinkSync(tmpWav);
    } catch {}
  }
}
