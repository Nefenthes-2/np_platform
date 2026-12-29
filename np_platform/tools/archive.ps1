# Run in Windows PowerShell or pwsh after npm run pack.
[CmdletBinding()]
param([string] $Build = '', [string] $MakerBuild = '', [string] $WebBuild = '')
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = Split-Path -Parent $PSScriptRoot
$language = Join-Path (Split-Path -Parent $root) 'npscript_core_engine'
$dist = Join-Path $root 'dist'
$version = (Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
if ($version -notmatch '^[\w.-]+$') { throw 'Invalid version' }
$base = "NP-Runner-$version-win-x64"
$makerBase = "NP-Maker-$version-win-x64"
if (-not $MakerBuild) { $MakerBuild = $makerBase }
if ($MakerBuild -cnotmatch ('^' + [regex]::Escape($makerBase) + '(-[0-9]+)?
if (-not $Build) { $Build = $base }
if ($Build -cnotmatch ('^' + [regex]::Escape($base) + '(-[0-9]+)?$')) { throw 'Use the output folder name printed by npm run pack' }
$binary = Join-Path $dist $Build
foreach ($folder in @($root, $language, $dist, $binary, $makerDir)) {
    $dir = Get-Item -LiteralPath $folder -Force
    if (!$dir.PSIsContainer -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw "Expected a local directory: $folder" }
}
foreach ($name in @('NP Maker.exe','resources/app/desktop/maker.html','resources/app/packages/maker/view.js','resources/app/packages/shared/generator-editor.js')) {
    if (!(Test-Path -LiteralPath (Join-Path $makerDir $name) -PathType Leaf)) { throw "Missing $name in Maker" }
}
if ((Test-Path -LiteralPath (Join-Path $makerDir 'resources/app/packages/runner')) -or
    (Test-Path -LiteralPath (Join-Path $binary 'resources/app/packages/maker'))) { throw 'Expected independent Windows packages' }
foreach ($name in @('NP Runner.exe', 'resources/app/packages/runner/view.js', 'resources/app/desktop/main.js', 'campaigns/expedition.npprj', 'campaigns/arena.npprj', 'campaigns/parcel.npprj', 'campaigns/outpost.npprj', 'campaigns/crossing.npprj', 'campaigns/lighthouse.npprj', 'campaigns/barfight.npprj', 'campaigns/workshop.npprj')) {
    if (!(Test-Path -LiteralPath (Join-Path $binary $name) -PathType Leaf)) { throw "Missing $name" }
}
$demos = @('expedition-signal.npprj', 'guard.npprj', 'guard-shift.npprj', 'travel-five.npprj', 'relay.npprj', 'tidegate.npprj',
    'legacy/0.6.0/arena.npprj', 'legacy/0.6.0/barfight.npprj', 'legacy/0.6.0/crossing.npprj',
    'legacy/0.6.0/expedition.npprj', 'legacy/0.6.0/expedition-signal.npprj', 'legacy/0.6.0/lighthouse.npprj',
    'legacy/0.6.0/outpost.npprj', 'legacy/0.6.0/parcel.npprj', 'legacy/0.6.0/relay.npprj', 'legacy/0.6.0/travel-five.npprj',
    'legacy/crossing.npprj', 'legacy/expedition.npprj', 'legacy/expedition-signal.npprj')
foreach ($demo in $demos) {
    if (!(Test-Path -LiteralPath (Join-Path $binary "campaigns/$demo") -PathType Leaf)) { throw "Missing $demo" }
}
$recipes = @('templates/two-detours.npprj','templates/market.npgen','templates/archive.npgen')
foreach ($sample in $recipes) {
    if (!(Test-Path -LiteralPath (Join-Path $binary $sample) -PathType Leaf)) { throw "Missing $sample" }
}
$suffix = $Build.Substring($base.Length)
$winZip = Join-Path $dist "$Build.zip"
$makerZip = Join-Path $dist "$MakerBuild.zip"
$srcZip = Join-Path $dist "NP-$version-sources$suffix.zip"
$checks = Join-Path $dist "SHA256SUMS-$version$suffix.txt"
$outputs = @($winZip, $makerZip, $srcZip, $checks)
if ($WebBuild) {
    $webName = "NP-Runner-Web-$version"
    if ($WebBuild -cnotmatch ('^' + [regex]::Escape($webName) + '(-[0-9]+)?$')) { throw 'Use the output folder name printed by npm run web:pack' }
    $webDir = Join-Path $dist $WebBuild
    $webInfo = Get-Item -LiteralPath $webDir -Force
    if (!$webInfo.PSIsContainer -or ($webInfo.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Expected a local browser directory' }
    foreach ($name in @('web/run.js','web/server.js','web/installation.js','web/lifecycle.js','web/autosave.js','web/backup-store.js','web/controls.js','web/recovery.js','web/recovery.css','core/index.js','NP-Runner-Web.cmd','examples/expedition.json','examples/arena.json','examples/parcel.json','examples/outpost.json','packages/runner/ui/sheets.js','examples/crossing.json','packages/runner/view.js')) {
        if (!(Test-Path -LiteralPath (Join-Path $webDir $name) -PathType Leaf)) { throw "Missing $name in browser distribution" }
    }
    foreach ($demo in $demos) {
        if (!(Test-Path -LiteralPath (Join-Path $webDir $demo) -PathType Leaf)) { throw "Missing $demo in browser distribution" }
        $winDemo = (Get-FileHash -LiteralPath (Join-Path $binary "campaigns/$demo") -Algorithm SHA256).Hash
        $webDemo = (Get-FileHash -LiteralPath (Join-Path $webDir $demo) -Algorithm SHA256).Hash
        if ($winDemo -ne $webDemo) { throw "Windows and web builds differ for $demo" }
    }
    foreach ($sample in $recipes) {
        $winSample = Get-FileHash -LiteralPath (Join-Path $binary $sample) -Algorithm SHA256
        $webSample = Get-FileHash -LiteralPath (Join-Path $webDir $sample) -Algorithm SHA256
        if ($winSample.Hash -ne $webSample.Hash) { throw "Windows and web builds differ for $sample" }
    }
    foreach ($asset in @('examples/relay.json', 'examples/art/relay.svg', 'packages/runner/ui/terrain.js',
        'examples/art/tidegate-court.jpg', 'examples/art/tidegate-river.png', 'examples/tidegate.json',
        'desktop/generator-file.js', 'desktop/generator-library.js', 'desktop/excursion-entities.js',
        'packages/shared/generator-editor.js', 'packages/shared/generator-editor.css', 'packages/shared/generator-model.js',
        'packages/shared/game-symbols.js','packages/shared/generator-preview.js', 'packages/engine/generator-placement.js', 'packages/project/generators.js',
        'desktop/excursion.js', 'packages/engine/wilderness.js', 'packages/engine/grid.js', 'packages/runner/ui/excursion.js',
        'packages/runner/ui/cell-labels.js', 'packages/runner/ui/layout.js', 'packages/runner/ui/ink.js',
        'packages/runner/src/sketches.js', 'packages/engine/src/teams.js')) {
        $winAsset = Get-FileHash -LiteralPath (Join-Path $binary "resources/app/$asset") -Algorithm SHA256
        $webAsset = Get-FileHash -LiteralPath (Join-Path $webDir $asset) -Algorithm SHA256
        if ($winAsset.Hash -ne $webAsset.Hash) { throw "Windows and web builds differ for $asset" }
    }
    $webZip = Join-Path $dist "$WebBuild.zip"
    $outputs += $webZip
}
foreach ($path in $outputs) {
    if (Test-Path -LiteralPath $path) { throw "Output exists: $path" }
}

# Pick only shipped files and the two source trees. Never follow links.
function Add-NPArchiveTree($Index, $Path, $Name, [bool]$Source) {
    $item = Get-Item -LiteralPath $Path -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Unexpected link: $Path" }
    if ($item.PSIsContainer) {
        foreach ($child in (Get-ChildItem -LiteralPath $Path -Force | Sort-Object Name)) {
            if ($Source -and ($child.Name.StartsWith('.') -or $child.Name -in @('node_modules','coverage','out','dist'))) { continue }
            Add-NPArchiveTree $Index $child.FullName "$Name/$($child.Name)" $Source
        }
    } else {
        if ($Source -and $item.Name -ne '.gitignore' -and $item.Extension -notin @('.js','.mjs','.cjs','.cmd','.ps1','.md','.txt','.html','.css','.json','.png','.jpg','.svg','.npscript')) {
            throw "Check source file: $Name"
        }
        $Index.Add($Name, $item.FullName)
    }
}

function Write-NPArchive($Index, $Path) {
    $file = [IO.Compression.ZipFile]::Open($Path, [IO.Compression.ZipArchiveMode]::Create, [Text.Encoding]::UTF8)
    try {
        foreach ($key in $Index.Keys) {
            $null = [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($file, $Index[$key], $key, [IO.Compression.CompressionLevel]::Optimal)
        }
    } finally { $file.Dispose() }
    $file = [IO.Compression.ZipFile]::OpenRead($Path)
    try {
        if ($file.Entries.Count -ne $Index.Count) { throw 'Unexpected entry count' }
        foreach ($key in $Index.Keys) {
            $stream = $file.GetEntry($key).Open()
            try { $actual = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash }
            finally { $stream.Dispose() }
            if ($actual -ne (Get-FileHash -LiteralPath $Index[$key] -Algorithm SHA256).Hash) { throw "Mismatch: $key" }
        }
    } finally { $file.Dispose() }
    Write-Host "Verified $($Index.Count) files in $Path"
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() + '  ' + [IO.Path]::GetFileName($Path)
}

$windows = [ordered]@{}
$maker = [ordered]@{}
Add-NPArchiveTree $maker $makerDir $MakerBuild $false
$source = [ordered]@{}
Add-NPArchiveTree $windows $binary $Build $false
foreach ($name in @('.gitignore','README.md','README.ru.md')) {
    $file = Join-Path (Split-Path -Parent $root) $name
    if (Test-Path -LiteralPath $file -PathType Leaf) { Add-NPArchiveTree $source $file $name $true }
}
foreach ($name in @('.gitignore','package.json','package-lock.json','script.js','README.md','README.ru.md','desktop','docs','examples','packages','test','tools','web','NP-Runner-Web.cmd')) {
    Add-NPArchiveTree $source (Join-Path $root $name) "np_platform/$name" $true
}
foreach ($name in @('.gitignore','.prettierrc.json','package.json','README.md','README.ru.md','src','bench','bin','docs','editors','examples','test')) {
    Add-NPArchiveTree $source (Join-Path $language $name) "npscript_core_engine/$name" $true
}
if ($WebBuild) {
    $web = [ordered]@{}
    Add-NPArchiveTree $web $webDir $WebBuild $false
}
$lines = @(Write-NPArchive $windows $winZip
           Write-NPArchive $maker $makerZip
           Write-NPArchive $source $srcZip
           if ($WebBuild) { Write-NPArchive $web $webZip })
$lines | Set-Content -LiteralPath $checks -Encoding ASCII -NoNewline:$false
$lines)) { throw 'Use the Maker folder printed by npm run pack' }
$makerDir = Join-Path $dist $MakerBuild
if (-not $Build) { $Build = $base }
if ($Build -cnotmatch ('^' + [regex]::Escape($base) + '(-[0-9]+)?$')) { throw 'Use the output folder name printed by npm run pack' }
$binary = Join-Path $dist $Build
foreach ($folder in @($root, $language, $dist, $binary)) {
    $dir = Get-Item -LiteralPath $folder -Force
    if (!$dir.PSIsContainer -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw "Expected a local directory: $folder" }
}
foreach ($name in @('NP.exe', 'resources/app/desktop/main.js', 'campaigns/expedition.npprj', 'campaigns/arena.npprj', 'campaigns/parcel.npprj', 'campaigns/outpost.npprj', 'campaigns/crossing.npprj', 'campaigns/lighthouse.npprj', 'campaigns/barfight.npprj', 'campaigns/workshop.npprj')) {
    if (!(Test-Path -LiteralPath (Join-Path $binary $name) -PathType Leaf)) { throw "Missing $name" }
}
$demos = @('expedition-signal.npprj', 'guard.npprj', 'guard-shift.npprj', 'travel-five.npprj', 'relay.npprj', 'tidegate.npprj',
    'legacy/0.6.0/arena.npprj', 'legacy/0.6.0/barfight.npprj', 'legacy/0.6.0/crossing.npprj',
    'legacy/0.6.0/expedition.npprj', 'legacy/0.6.0/expedition-signal.npprj', 'legacy/0.6.0/lighthouse.npprj',
    'legacy/0.6.0/outpost.npprj', 'legacy/0.6.0/parcel.npprj', 'legacy/0.6.0/relay.npprj', 'legacy/0.6.0/travel-five.npprj',
    'legacy/crossing.npprj', 'legacy/expedition.npprj', 'legacy/expedition-signal.npprj')
foreach ($demo in $demos) {
    if (!(Test-Path -LiteralPath (Join-Path $binary "campaigns/$demo") -PathType Leaf)) { throw "Missing $demo" }
}
$recipes = @('templates/two-detours.npprj','templates/market.npgen','templates/archive.npgen')
foreach ($sample in $recipes) {
    if (!(Test-Path -LiteralPath (Join-Path $binary $sample) -PathType Leaf)) { throw "Missing $sample" }
}
$suffix = $Build.Substring($base.Length)
$winZip = Join-Path $dist "$Build.zip"
$srcZip = Join-Path $dist "NP-$version-sources$suffix.zip"
$checks = Join-Path $dist "SHA256SUMS-$version$suffix.txt"
$outputs = @($winZip, $srcZip, $checks)
if ($WebBuild) {
    $webName = "NP-Runner-Web-$version"
    if ($WebBuild -cnotmatch ('^' + [regex]::Escape($webName) + '(-[0-9]+)?$')) { throw 'Use the output folder name printed by npm run web:pack' }
    $webDir = Join-Path $dist $WebBuild
    $webInfo = Get-Item -LiteralPath $webDir -Force
    if (!$webInfo.PSIsContainer -or ($webInfo.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Expected a local browser directory' }
    foreach ($name in @('web/run.js','web/server.js','web/installation.js','web/lifecycle.js','web/autosave.js','web/backup-store.js','web/controls.js','web/recovery.js','web/recovery.css','core/index.js','NP-Runner-Web.cmd','examples/expedition.json','examples/arena.json','examples/parcel.json','examples/outpost.json','packages/runner/ui/sheets.js','examples/crossing.json','packages/runner/view.js')) {
        if (!(Test-Path -LiteralPath (Join-Path $webDir $name) -PathType Leaf)) { throw "Missing $name in browser distribution" }
    }
    foreach ($demo in $demos) {
        if (!(Test-Path -LiteralPath (Join-Path $webDir $demo) -PathType Leaf)) { throw "Missing $demo in browser distribution" }
        $winDemo = (Get-FileHash -LiteralPath (Join-Path $binary "campaigns/$demo") -Algorithm SHA256).Hash
        $webDemo = (Get-FileHash -LiteralPath (Join-Path $webDir $demo) -Algorithm SHA256).Hash
        if ($winDemo -ne $webDemo) { throw "Windows and web builds differ for $demo" }
    }
    foreach ($sample in $recipes) {
        $winSample = Get-FileHash -LiteralPath (Join-Path $binary $sample) -Algorithm SHA256
        $webSample = Get-FileHash -LiteralPath (Join-Path $webDir $sample) -Algorithm SHA256
        if ($winSample.Hash -ne $webSample.Hash) { throw "Windows and web builds differ for $sample" }
    }
    foreach ($asset in @('examples/relay.json', 'examples/art/relay.svg', 'packages/runner/ui/terrain.js',
        'examples/art/tidegate-court.jpg', 'examples/art/tidegate-river.png', 'examples/tidegate.json',
        'desktop/generator-file.js', 'desktop/generator-library.js', 'desktop/excursion-entities.js',
        'packages/shared/generator-editor.js', 'packages/shared/generator-editor.css', 'packages/shared/generator-model.js',
        'packages/shared/game-symbols.js','packages/shared/generator-preview.js', 'packages/engine/generator-placement.js', 'packages/project/generators.js',
        'desktop/excursion.js', 'packages/engine/wilderness.js', 'packages/engine/grid.js', 'packages/runner/ui/excursion.js',
        'packages/runner/ui/cell-labels.js', 'packages/runner/ui/layout.js', 'packages/runner/ui/ink.js',
        'packages/runner/src/sketches.js', 'packages/engine/src/teams.js')) {
        $winAsset = Get-FileHash -LiteralPath (Join-Path $binary "resources/app/$asset") -Algorithm SHA256
        $webAsset = Get-FileHash -LiteralPath (Join-Path $webDir $asset) -Algorithm SHA256
        if ($winAsset.Hash -ne $webAsset.Hash) { throw "Windows and web builds differ for $asset" }
    }
    $webZip = Join-Path $dist "$WebBuild.zip"
    $outputs += $webZip
}
foreach ($path in $outputs) {
    if (Test-Path -LiteralPath $path) { throw "Output exists: $path" }
}

# Pick only shipped files and the two source trees. Never follow links.
function Add-NPArchiveTree($Index, $Path, $Name, [bool]$Source) {
    $item = Get-Item -LiteralPath $Path -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Unexpected link: $Path" }
    if ($item.PSIsContainer) {
        foreach ($child in (Get-ChildItem -LiteralPath $Path -Force | Sort-Object Name)) {
            if ($Source -and ($child.Name.StartsWith('.') -or $child.Name -in @('node_modules','coverage','out','dist'))) { continue }
            Add-NPArchiveTree $Index $child.FullName "$Name/$($child.Name)" $Source
        }
    } else {
        if ($Source -and $item.Name -ne '.gitignore' -and $item.Extension -notin @('.js','.mjs','.cjs','.cmd','.ps1','.md','.txt','.html','.css','.json','.png','.jpg','.svg','.npscript')) {
            throw "Check source file: $Name"
        }
        $Index.Add($Name, $item.FullName)
    }
}

function Write-NPArchive($Index, $Path) {
    $file = [IO.Compression.ZipFile]::Open($Path, [IO.Compression.ZipArchiveMode]::Create, [Text.Encoding]::UTF8)
    try {
        foreach ($key in $Index.Keys) {
            $null = [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($file, $Index[$key], $key, [IO.Compression.CompressionLevel]::Optimal)
        }
    } finally { $file.Dispose() }
    $file = [IO.Compression.ZipFile]::OpenRead($Path)
    try {
        if ($file.Entries.Count -ne $Index.Count) { throw 'Unexpected entry count' }
        foreach ($key in $Index.Keys) {
            $stream = $file.GetEntry($key).Open()
            try { $actual = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash }
            finally { $stream.Dispose() }
            if ($actual -ne (Get-FileHash -LiteralPath $Index[$key] -Algorithm SHA256).Hash) { throw "Mismatch: $key" }
        }
    } finally { $file.Dispose() }
    Write-Host "Verified $($Index.Count) files in $Path"
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() + '  ' + [IO.Path]::GetFileName($Path)
}

$windows = [ordered]@{}
$source = [ordered]@{}
Add-NPArchiveTree $windows $binary $Build $false
foreach ($name in @('.gitignore','README.md','README.ru.md')) {
    $file = Join-Path (Split-Path -Parent $root) $name
    if (Test-Path -LiteralPath $file -PathType Leaf) { Add-NPArchiveTree $source $file $name $true }
}
foreach ($name in @('.gitignore','package.json','package-lock.json','script.js','README.md','README.ru.md','desktop','docs','examples','packages','test','tools','web','NP-Runner-Web.cmd')) {
    Add-NPArchiveTree $source (Join-Path $root $name) "np_platform/$name" $true
}
foreach ($name in @('.gitignore','.prettierrc.json','package.json','README.md','README.ru.md','src','bench','bin','docs','editors','examples','test')) {
    Add-NPArchiveTree $source (Join-Path $language $name) "npscript_core_engine/$name" $true
}
if ($WebBuild) {
    $web = [ordered]@{}
    Add-NPArchiveTree $web $webDir $WebBuild $false
}
$lines = @(Write-NPArchive $windows $winZip
           Write-NPArchive $source $srcZip
           if ($WebBuild) { Write-NPArchive $web $webZip })
$lines | Set-Content -LiteralPath $checks -Encoding ASCII -NoNewline:$false
$lines
