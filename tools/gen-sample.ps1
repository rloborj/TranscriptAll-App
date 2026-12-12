# Gera um WAV de amostra (16 kHz, mono) usando o sintetizador de voz do Windows.
Add-Type -AssemblyName System.Speech

$out = Join-Path $PSScriptRoot "..\assets\sample-16k.wav"
New-Item -ItemType Directory -Force -Path (Split-Path $out) | Out-Null
$out = [System.IO.Path]::GetFullPath($out)

$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$pt = $synth.GetInstalledVoices() |
    Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -like 'pt*' } |
    Select-Object -First 1

if ($pt) {
    $synth.SelectVoice($pt.VoiceInfo.Name)
    $text = "Olá! Este é um teste do TranscriptAll, o aplicativo de transcrição de áudio em tempo real com inteligência artificial gratuita. A reunião começa às dez horas da manhã, e o orçamento aprovado foi de cinquenta mil reais."
} else {
    $synth.SelectVoice($synth.GetInstalledVoices()[0].VoiceInfo.Name)
    $text = "Hello! This is a test of TranscriptAll, the real-time audio transcription app with free artificial intelligence. The meeting starts at ten in the morning, and the approved budget was fifty thousand dollars."
}

$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$synth.SetOutputToWaveFile($out, $fmt)
$synth.Speak($text)
$synth.SetOutputToNull()
$synth.Dispose()

$item = Get-Item $out
Write-Output ("OK: {0} ({1} bytes) voz={2}" -f $item.FullName, $item.Length, $(if ($pt) { $pt.VoiceInfo.Name } else { 'en' }))
