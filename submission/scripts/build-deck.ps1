param(
    [Parameter(Mandatory = $true)]
    [string]$ArtifactModules,
    [string]$Node = 'node',
    [string]$Python = 'python'
)

$ErrorActionPreference = 'Stop'
$submissionDir = Split-Path -Parent $PSScriptRoot
$deckPath = Join-Path $submissionDir 'nammavoice-pitch-deck.pptx'
$pdfPath = Join-Path $submissionDir 'nammavoice-pitch-deck.pdf'
$env:ARTIFACT_MODULES = (Resolve-Path -LiteralPath $ArtifactModules).Path

& $Node (Join-Path $PSScriptRoot 'build-deck.mjs')
if ($LASTEXITCODE -ne 0) { throw "Presentation generation failed." }

$powerPoint = New-Object -ComObject PowerPoint.Application
$presentation = $null
try {
    $presentation = $powerPoint.Presentations.Open($deckPath, -1, 0, 0)
    $presentation.SaveAs($pdfPath, 32)
} finally {
    if ($null -ne $presentation) { $presentation.Close() }
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($powerPoint)
}

& $Python (Join-Path $PSScriptRoot 'verify-deck.py')
if ($LASTEXITCODE -ne 0) { throw "Presentation validation failed." }
