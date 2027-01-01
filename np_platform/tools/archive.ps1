# Run in Windows PowerShell or pwsh after npm run pack.
[CmdletBinding()]
param(
    [string] $Build = '', [string] $MakerBuild = '', [string] $WebBuild = '',
    [switch] $CheckOnly, [string] $PlatformBuild = '', [string] $Stage = ''
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = Split-Path -Parent $PSScriptRoot
$language = Join-Path (Split-Path -Parent $root) 'npscript_core_engine'
$dist = Join-Path $root 'dist'
if ($Stage) {
    $dir = Get-Item -LiteralPath $Stage -Force
    if (!$dir.PSIsContainer -or $dir.Name -cnotmatch '^\.np-[a-zA-Z0-9]{6}$' -or
        $dir.Parent.Name -cne 'dist' -or ($dir.Parent.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Expected a private build directory inside dist'
    }
    $dist = $dir.FullName
}
$version = (Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
if ($version -notmatch '^[\w.-]+$') { throw 'Invalid version' }
$base = "NP-Runner-$version-win-x64"
$platformBase = "NP-Platform-$version-win-x64"
$makerBase = "NP-Maker-$version-win-x64"
function Resolve-NPWindowsBuild([string] $Folder, [string] $Stem, [string] $Option) {
    $pattern = '^' + [regex]::Escape($Stem) + '(-[0-9]+)?$'
    if ($Folder) {
        if ($Folder -cnotmatch $pattern) { throw "Use the folder printed by npm run pack for -$Option" }
        return $Folder
    }
    $matchesOnDisk = @(Get-ChildItem -LiteralPath $dist -Directory | Where-Object { $_.Name -cmatch $pattern })
    if ($matchesOnDisk.Count -ne 1) { throw "Specify -$Option to select one $Stem build" }
    return $matchesOnDisk[0].Name
}
$PlatformBuild = Resolve-NPWindowsBuild $PlatformBuild $platformBase 'PlatformBuild'
$platformDir = Join-Path $dist $PlatformBuild
$MakerBuild = Resolve-NPWindowsBuild $MakerBuild $makerBase 'MakerBuild'
$makerDir = Join-Path $dist $MakerBuild
$Build = Resolve-NPWindowsBuild $Build $base 'Build'
$binary = Join-Path $dist $Build
if ($Stage) { $WebBuild = Resolve-NPWindowsBuild $WebBuild "NP-Runner-Web-$version" 'WebBuild' }
foreach ($folder in @($root, $language, $dist, $platformDir, $binary, $makerDir)) {
    $dir = Get-Item -LiteralPath $folder -Force
    if (!$dir.PSIsContainer -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw "Expected a local directory: $folder" }
}
foreach ($name in @('NP Maker.exe','resources/app/desktop/maker.html','resources/app/packages/maker/view.js','resources/app/packages/shared/generator-editor.js',
    'resources/app/packages/maker/pack-editor.js', 'resources/app/packages/maker/asset-registry.js',
    'resources/app/packages/maker/matrix-json.js', 'resources/app/desktop/pack-inspector.js')) {
    if (!(Test-Path -LiteralPath (Join-Path $makerDir $name) -PathType Leaf)) { throw "Missing $name in Maker" }
}
function Assert-NPComponent([string] $Folder, [string] $Component, [string] $Product, [string[]] $Excluded) {
    $app = Join-Path $Folder 'resources/app'
    $info = Get-Content -LiteralPath (Join-Path $app 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($info.npComponent -cne $Component -or $info.productName -cne $Product -or
        $info.main -cne 'desktop/main.js' -or $info.version -cne $version) { throw "Mismatched $Product manifest" }
    foreach ($item in $Excluded) {
        if (Test-Path -LiteralPath (Join-Path $app $item)) { throw "Unexpected $item in $Product" }
    }
}
Assert-NPComponent $platformDir 'platform' 'NP Platform' @()
if (!(Test-Path -LiteralPath (Join-Path $platformDir 'NP Platform.exe') -PathType Leaf)) { throw 'Missing NP Platform.exe' }
Assert-NPComponent $makerDir 'maker' 'NP Maker' @('packages/runner','desktop/app.js','desktop/index.html','desktop/game.js','desktop/smoke-runner.js')
Assert-NPComponent $binary 'runner' 'NP Runner' @('packages/maker','desktop/maker-app.js','desktop/maker.html','desktop/smoke-maker.js')
foreach ($name in @('NP Runner.exe', 'languages/English.json', 'resources/app/packages/runner/view.js', 'resources/app/desktop/main.js', 'campaigns/expedition.npprj', 'campaigns/arena.npprj', 'campaigns/parcel.npprj', 'campaigns/outpost.npprj', 'campaigns/crossing.npprj', 'campaigns/lighthouse.npprj', 'campaigns/barfight.npprj', 'campaigns/workshop.npprj')) {
    if (!(Test-Path -LiteralPath (Join-Path $binary $name) -PathType Leaf)) { throw "Missing $name" }
}
$demos = @('loot.npprj', 'farhex.npprj', 'watch5.npprj',
    'expedition-signal.npprj', 'guard.npprj', 'guard-shift.npprj', 'travel-five.npprj', 'relay.npprj', 'tidegate.npprj',
    'legacy/0.9.0/expedition.npprj', 'legacy/0.9.0/expedition-signal.npprj',
    'legacy/0.9.0/arena.npprj', 'legacy/0.9.0/crossing.npprj', 'legacy/0.9.0/outpost.npprj',
    'legacy/0.6.0/arena.npprj', 'legacy/0.6.0/barfight.npprj', 'legacy/0.6.0/crossing.npprj',
    'legacy/0.6.0/expedition.npprj', 'legacy/0.6.0/expedition-signal.npprj', 'legacy/0.6.0/lighthouse.npprj',
    'legacy/0.6.0/outpost.npprj', 'legacy/0.6.0/parcel.npprj', 'legacy/0.6.0/relay.npprj', 'legacy/0.6.0/travel-five.npprj',
    'legacy/crossing.npprj', 'legacy/expedition.npprj', 'legacy/expedition-signal.npprj')
foreach ($demo in $demos) {
    if (!(Test-Path -LiteralPath (Join-Path $binary "campaigns/$demo") -PathType Leaf)) { throw "Missing $demo" }
}
foreach ($file in (Get-ChildItem -LiteralPath (Join-Path $binary 'campaigns') -Filter '*.npprj' -Recurse -File)) {
    $relative = $file.FullName.Substring($binary.Length + 1)
    $expected = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
    foreach ($product in @($makerDir, $platformDir)) {
        if ($expected -ne (Get-FileHash -LiteralPath (Join-Path $product $relative) -Algorithm SHA256).Hash) {
            throw "Campaign mismatch: $product $relative"
        }
    }
}
$recipes = @('templates/two-detours.npprj','templates/market.npgen','templates/archive.npgen')
foreach ($sample in $recipes) {
    if (!(Test-Path -LiteralPath (Join-Path $binary $sample) -PathType Leaf)) { throw "Missing $sample" }
}
# Verify the same self-contained exercise and the same project reader in
# every distribution. A stale component must fail before an archive is created.
$exercise = @('packs/lighthouse-packs.npprj', 'packs/light-lens.nppack', 'packs/power-meter.nppack',
    'packs/signal-scale.nppack', 'packs/lighthouse-conflicts.txt')
$walkthrough = @(Get-ChildItem -LiteralPath (Join-Path $binary 'packs') -File -Filter '*.txt' |
    Where-Object { $_.Name -ne 'lighthouse-conflicts.txt' })
if (!$walkthrough.Count) { throw 'Missing the pack exercise instructions' }
foreach ($guide in $walkthrough) { $exercise += 'packs/' + $guide.Name }
$platformModules = @('desktop/smoke-platform-gestures.js', 'desktop/smoke-platform-zones.js', 'desktop/smoke-platform-graph.js',
    'tools/guide/geometry.mjs', 'tools/guide/platform-editors.json',
    'desktop/smoke-platform-editors.js', 'desktop/calibration-sample.js', 'desktop/smoke-platform-calibration.js', 'desktop/smoke-platform-fragments.js',
    'desktop/platform.html', 'desktop/platform.css', 'desktop/shore.svg', 'desktop/platform.js',
    'desktop/platform-host.js', 'desktop/platform-preload.cjs', 'desktop/platform-maker.js', 'desktop/recent.js',
    'desktop/guide-preload.cjs', 'desktop/smoke-platform-table.js', 'desktop/table-samples.js',
    'desktop/smoke-platform-access.js', 'desktop/smoke-platform.js', 'desktop/smoke-platform-tour.js',
    'desktop/smoke-platform-inspector.js', 'desktop/smoke-platform-maker.js', 'desktop/smoke-platform-paper.js')
$makerModules = @(
    'desktop/try-action.js', 'packages/maker/inline-rename.js', 'packages/maker/modifier-english.js',
    'packages/maker/modifier-form.js', 'packages/maker/names.js', 'packages/maker/number-field.js',
    'packages/maker/rule-forms.js', 'packages/maker/script-controls.js', 'packages/maker/template-forms.js',
    'packages/maker/trial.js',
    'desktop/maker-profile.js', 'desktop/maker-profile.css', 'desktop/maker-preferences.js',
    'desktop/maker-english.js', 'desktop/maker-english-guide.js',
    'desktop/maker-layout.js', 'desktop/maker-layout.css', 'desktop/maker-docks.js',
    'desktop/smoke-maker.js', 'packages/maker/portal-focus.js', 'packages/maker/pack-selection.js', 'packages/maker/map-layers.js',
    'packages/maker/board.js', 'packages/maker/chart.js', 'packages/maker/entities.js', 'packages/maker/entity-clones.js',
    'packages/maker/calibration-paint.js', 'packages/maker/calibration-stage.js', 'packages/maker/calibration-panel.js',
    'packages/maker/calibration.css', 'packages/maker/grid-forms.js', 'packages/maker/grid-lines.js',
    'packages/maker/map-adjustment.js', 'packages/maker/map-calibration.js', 'packages/maker/map-resize.js',
    'packages/maker/map-render.js', 'packages/maker/map-words.js', 'packages/maker/map.js', 'packages/maker/map-fragment.js',
    'packages/maker/fragment-actions.js', 'packages/maker/fragment-dialog.js', 'packages/maker/fragment-layers.js', 'packages/maker/fragment-preview.js',
    'packages/maker/fragment-selection.js', 'packages/maker/fragment-surface.js', 'packages/maker/fragment-ui.js',
    'packages/maker/fragments.css', 'packages/maker/style.css', 'packages/maker/ui.js', 'packages/maker/view.js',
    'packages/maker/inspector-cell.js', 'packages/maker/inspector-draft.js', 'packages/maker/inspector-en.js',
    'packages/maker/inspector-fields.js', 'packages/maker/inspector-group.js', 'packages/maker/inspector-values.js',
    'packages/maker/inspector.css', 'packages/maker/selection.js', 'packages/maker/selection-ui.js',
    'packages/maker/map-catalog.js', 'packages/maker/map-menu.js', 'packages/maker/portal-graph.js', 'packages/maker/portal-graph.css',
    'packages/maker/portal-model.js', 'packages/maker/portal-links.js', 'packages/maker/portal-preview.js',
    'packages/maker/portal-words.js', 'packages/maker/portal-panel.js', 'packages/maker/zone-paint.js',
    'packages/maker/zone-editor.js', 'packages/maker/zone-render.js',
    'desktop/maker.html', 'desktop/maker-app.js', 'packages/maker/entity-library.js',
    'packages/maker/access.js', 'packages/maker/access.css', 'packages/maker/export-access.js',
    'packages/maker/entity-library-forms.js', 'packages/maker/entity-library.css')
$tableModules = @(
    'desktop/game.js', 'desktop/practice.js', 'desktop/session-changes.js', 'packages/runner/index.js',
    'packages/runner/locales/editor-speed.js', 'packages/runner/locales/en.js', 'packages/runner/locales/modifiers.js',
    'packages/runner/locales/personal-map.js', 'packages/runner/locales/quick-access.js',
    'packages/runner/locales/table-status.js', 'packages/runner/src/channel.js', 'packages/runner/src/client.js',
    'packages/runner/src/extensions.js', 'packages/runner/src/presence.js', 'packages/runner/src/room.js',
    'packages/runner/ui/actions.js', 'packages/runner/ui/bindings.js', 'packages/runner/ui/clock.js',
    'packages/runner/ui/command-search.css', 'packages/runner/ui/command-search.js', 'packages/runner/ui/context.js',
    'packages/runner/ui/dialogs.js', 'packages/runner/ui/favorites.js', 'packages/runner/ui/focus-mode.css',
    'packages/runner/ui/focus-mode.js', 'packages/runner/ui/map-notes-store.js', 'packages/runner/ui/map-notes.css',
    'packages/runner/ui/map-notes.js', 'packages/runner/ui/modifiers.css', 'packages/runner/ui/modifiers.js',
    'packages/runner/ui/next-turn.js', 'packages/runner/ui/parameters.js', 'packages/runner/ui/rulings.js',
    'packages/runner/ui/table-ping.js', 'packages/runner/ui/table-status.css', 'packages/runner/ui/table-status.js',
    'packages/runner/ui/workshop-catalog.js', 'packages/runner/ui/workshop-forms.js',
    'packages/runner/ui/workshop-model.js', 'packages/runner/ui/workshop-names.js',
    'packages/runner/ui/workshop-number.js', 'packages/runner/ui/workshop-rename.js',
    'packages/runner/ui/world-tools.js',
    'desktop/portal-votes.js', 'packages/runner/ui/portal-vote.js', 'packages/runner/ui/portal-vote.css',
    'packages/runner/locales/portal.js', 'packages/runner/src/picture-ids.js', 'packages/runner/ui/preferences.css',
    'packages/runner/locales/library.js', 'packages/runner/locales/web.js', 'packages/runner/locales/generator.js',
    'packages/runner/ui/terrain.js', 'packages/runner/ui/map-layers.js', 'packages/runner/ui/map-layers.css', 'packages/runner/locales/map-layers.js',
    'packages/runner/ui/player-view.js', 'packages/runner/ui/player-view.css', 'packages/runner/locales/player-view.js',
    'packages/runner/ui/turn-feedback.js', 'packages/runner/ui/turn-feedback.css', 'packages/runner/locales/turn-feedback.js',
    'desktop/workshop.js', 'desktop/workshop-catalog.js', 'desktop/workshop-layer.js',
    'web/media.js', 'web/import-media.js',
    'desktop/party-imports.js', 'desktop/table-import.js', 'desktop/import-files.js', 'desktop/import-entities.js',
    'desktop/import-maps.js', 'desktop/sound.js', 'desktop/sound-set.js', 'desktop/music-transfer.js', 'desktop/sound.css',
    'packages/runner/src/music-format.js', 'packages/runner/src/uploads.js', 'packages/runner/src/music.js',
    'packages/runner/ui/context-create.js', 'packages/runner/ui/import-fields.js', 'packages/runner/ui/imports.js',
    'packages/runner/ui/imports.css', 'packages/runner/ui/palette-catalog.js', 'packages/runner/ui/palette-preferences.js',
    'packages/runner/ui/palette-terrain.js', 'packages/runner/ui/world-palette.css', 'packages/runner/ui/world-palette.js',
    'packages/runner/locales/palette.js', 'packages/runner/locales/imports.js', 'packages/runner/locales/sound.js',
    'desktop/workshop-access.js', 'packages/runner/ui/workshop-access.js', 'packages/runner/ui/entity-preview.js',
    'packages/runner/ui/action-access.js', 'packages/runner/locales/action-access.js',
    'packages/runner/ui/widgets.js', 'packages/runner/ui/board.js', 'packages/runner/view.js', 'packages/runner/style.css',
    'desktop/workshop-edits.js', 'desktop/workshop-formulas.js', 'packages/runner/ui/workshop.js',
    'packages/runner/ui/workshop.css', 'packages/runner/src/paper.js', 'packages/runner/ui/paper.js',
    'packages/runner/ui/paper-board.js', 'packages/runner/ui/paper.css', 'packages/runner/locales/paper.js')
$projectModules = @(
    'packages/engine/index.js', 'packages/engine/src/actions.js', 'packages/engine/src/audience.js',
    'packages/engine/src/brush-objects.js', 'packages/engine/src/journal.js', 'packages/engine/src/modifiers.js',
    'packages/engine/src/number-edits.js', 'packages/engine/src/protocol.js', 'packages/engine/src/rulings.js',
    'packages/engine/src/state.js', 'packages/engine/src/steps.js', 'packages/engine/src/transfer.js',
    'packages/engine/src/view.js', 'packages/project/src/scene.js', 'packages/shared/inline-name.js',
    'packages/shared/modifier-point.js', 'packages/shared/npc-names.js', 'packages/shared/number-edit.js',
    'desktop/catalog.js', 'desktop/library.js', 'desktop/library.css',
    'examples/loot.json', 'examples/art/loot.svg', 'examples/farhex.json', 'examples/art/farhex.svg',
    'examples/watch5.json', 'examples/art/watch5.svg', 'packages/project/src/portals.js',
    'packages/shared/blank-en.js', 'packages/shared/library-en.js', 'packages/shared/appearance.js', 'packages/shared/generator-en.js',
    'packages/shared/map-fit.js', 'packages/project/src/maps.js', 'packages/engine/src/map.js',
    'packages/engine/src/fields.js', 'packages/engine/src/fog.js',
    'packages/shared/portal-network.js', 'packages/shared/zone-layers.js', 'packages/engine/src/layers.js',
    'packages/engine/src/portals.js', 'packages/engine/src/zone-events.js', 'packages/engine/src/zone-state.js',
    'packages/engine/src/zone-view.js', 'packages/project/blank-type.js', 'packages/project/src/blank-project.js',
    'desktop/escape.js', 'desktop/hints.js', 'desktop/theme.css', 'packages/shared/entity-access.js',
    'packages/engine/src/board-edits.js', 'packages/engine/src/visibility.js', 'packages/engine/src/brushes.js',
    'packages/engine/src/access.js', 'packages/engine/src/costs.js', 'packages/project/src/access.js',
    'packages/project/src/template-catalog.js', 'packages/shared/entity-group.js', 'packages/engine/src/workshop.js',
    'desktop/blank-source.js', 'desktop/blank-dialog.js', 'desktop/blank-dialog.css', 'desktop/open-rules.js',
    'desktop/playable.js', 'packages/project/src/overlays.js', 'packages/project/src/pack-inputs.js',
    'packages/project/src/make-pack.js', 'packages/project/src/archive.js', 'packages/project/src/save-resources.js')
$adventureHash = (Get-FileHash -LiteralPath (Join-Path $root 'docs/Adventures.txt') -Algorithm SHA256).Hash
$coreHash = (Get-FileHash -LiteralPath (Join-Path $root '../npscript_core_engine/src/language/locations.js') -Algorithm SHA256).Hash
foreach ($product in @($makerDir, $platformDir, $binary)) {
    if ($adventureHash -ne (Get-FileHash -LiteralPath (Join-Path $product 'Adventures.txt') -Algorithm SHA256).Hash -or
        $coreHash -ne (Get-FileHash -LiteralPath (Join-Path $product 'resources/app/core/language/locations.js') -Algorithm SHA256).Hash) {
        throw "Stale game instructions or map operations in $product"
    }
}
foreach ($sample in ($exercise + $recipes)) {
    $expected = (Get-FileHash -LiteralPath (Join-Path $binary $sample) -Algorithm SHA256).Hash
    foreach ($product in @($makerDir, $platformDir)) {
        if ($expected -ne (Get-FileHash -LiteralPath (Join-Path $product $sample) -Algorithm SHA256).Hash) {
            throw "Windows builds differ for $sample"
        }
    }
}
foreach ($asset in ($projectModules + $platformModules + $makerModules + $tableModules +
        @('desktop/protocol.js', 'desktop/main.js', 'desktop/preload.cjs', 'desktop/top-bar.js', 'desktop/top-bar.css'))) {
    $expected = (Get-FileHash -LiteralPath (Join-Path $root $asset) -Algorithm SHA256).Hash
    $products = @($platformDir)
    if ($asset -notin $platformModules) {
        if ($asset -notin $tableModules) { $products += $makerDir }
        if ($asset -notin $makerModules) { $products += $binary }
    }
    foreach ($product in $products) {
        if ($expected -ne (Get-FileHash -LiteralPath (Join-Path $product "resources/app/$asset") -Algorithm SHA256).Hash) {
            throw "Rebuild $product to update $asset"
        }
    }
}
$suffix = $Build.Substring($base.Length)
$platformZip = Join-Path $dist "$PlatformBuild.zip"
$winZip = Join-Path $dist "$Build.zip"
$makerZip = Join-Path $dist "$MakerBuild.zip"
$srcZip = Join-Path $dist "NP-$version-sources$suffix.zip"
$checks = Join-Path $dist "SHA256SUMS-$version$suffix.txt"
$products = @($platformDir, $makerDir, $binary)
$outputs = @($platformZip, $winZip, $makerZip, $srcZip, $checks)
if ($WebBuild) {
    $webName = "NP-Runner-Web-$version"
    if ($WebBuild -cnotmatch ('^' + [regex]::Escape($webName) + '(-[0-9]+)?$')) { throw 'Use the output folder name printed by npm run web:pack' }
    $webDir = Join-Path $dist $WebBuild
    $products += $webDir
    $webInfo = Get-Item -LiteralPath $webDir -Force
    if (!$webInfo.PSIsContainer -or ($webInfo.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Expected a local browser directory' }
    $webManifest = Get-Content -LiteralPath (Join-Path $webDir 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($webManifest.name -cne 'np-runner-web' -or $webManifest.version -cne $version -or
        $webManifest.scripts.start -cne 'node web/run.js') { throw 'Mismatched Web manifest' }
    foreach ($item in @('packages/maker','desktop/maker-app.js','desktop/maker.html','desktop/main.js')) {
        if (Test-Path -LiteralPath (Join-Path $webDir $item)) { throw "Unexpected $item in Runner Web" }
    }
    foreach ($name in @('languages/English.json','web/run.js','web/server.js','web/installation.js','web/lifecycle.js','web/autosave.js','web/backup-store.js','web/controls.js','web/recovery.js','web/recovery.css','core/index.js','NP-Runner-Web.cmd','examples/expedition.json','examples/arena.json','examples/parcel.json','examples/outpost.json','packages/runner/ui/sheets.js','examples/crossing.json','packages/runner/view.js')) {
        if (!(Test-Path -LiteralPath (Join-Path $webDir $name) -PathType Leaf)) { throw "Missing $name in browser distribution" }
    }
    if ($adventureHash -ne (Get-FileHash -LiteralPath (Join-Path $webDir 'Adventures.txt') -Algorithm SHA256).Hash -or
        $coreHash -ne (Get-FileHash -LiteralPath (Join-Path $webDir 'core/language/locations.js') -Algorithm SHA256).Hash) {
        throw 'Stale game instructions or map operations in Runner Web'
    }
    foreach ($demo in $demos) {
        if (!(Test-Path -LiteralPath (Join-Path $webDir $demo) -PathType Leaf)) { throw "Missing $demo in browser distribution" }
        $winDemo = (Get-FileHash -LiteralPath (Join-Path $binary "campaigns/$demo") -Algorithm SHA256).Hash
        $webDemo = (Get-FileHash -LiteralPath (Join-Path $webDir $demo) -Algorithm SHA256).Hash
        if ($winDemo -ne $webDemo) { throw "Windows and web builds differ for $demo" }
    }
    foreach ($sample in ($exercise + $recipes + 'languages/English.json')) {
        $winSample = Get-FileHash -LiteralPath (Join-Path $binary $sample) -Algorithm SHA256
        $webSample = Get-FileHash -LiteralPath (Join-Path $webDir $sample) -Algorithm SHA256
        if ($winSample.Hash -ne $webSample.Hash) { throw "Windows and web builds differ for $sample" }
    }
    foreach ($asset in ($projectModules + $tableModules + @('examples/relay.json', 'examples/art/relay.svg',
        'examples/art/tidegate-court.jpg', 'examples/art/tidegate-river.png', 'examples/tidegate.json',
        'desktop/generator-file.js', 'desktop/generator-library.js', 'desktop/excursion-entities.js',
        'desktop/room-services.js', 'desktop/party-state.js', 'desktop/host-transfer.js',
        'desktop/priority-desk.js', 'desktop/material-files.js',
        'packages/runner/src/pictures.js', 'packages/runner/src/exchange.js',
        'packages/runner/ui/session-dialogs.js', 'packages/runner/ui/room-files.js', 'packages/runner/ui/pack-dialogs.js',
        'packages/shared/generator-editor.js', 'packages/shared/generator-editor.css', 'packages/shared/generator-model.js',
        'packages/shared/game-symbols.js','packages/shared/generator-preview.js', 'packages/engine/generator-placement.js', 'packages/project/generators.js',
        'desktop/excursion.js', 'packages/engine/wilderness.js', 'packages/engine/grid.js', 'packages/runner/ui/excursion.js',
        'packages/runner/ui/cell-labels.js', 'packages/runner/ui/layout.js', 'packages/runner/ui/ink.js',
        'packages/runner/ui/preferences.js', 'packages/runner/ui/world-strokes.js',
        'packages/runner/locales/files.js', 'packages/runner/locale.js', 'packages/runner/src/lobby.js',
        'packages/runner/src/sketches.js', 'packages/engine/src/teams.js'))) {
        $winAsset = Get-FileHash -LiteralPath (Join-Path $binary "resources/app/$asset") -Algorithm SHA256
        $webAsset = Get-FileHash -LiteralPath (Join-Path $webDir $asset) -Algorithm SHA256
        if ($winAsset.Hash -ne $webAsset.Hash) { throw "Windows and web builds differ for $asset" }
    }
    foreach ($asset in @('web/app.js', 'web/bridge.js', 'web/media.js', 'web/media-client.js', 'web/import-media.js', 'web/server.js')) {
        $expected = (Get-FileHash -LiteralPath (Join-Path $root $asset) -Algorithm SHA256).Hash
        if ($expected -ne (Get-FileHash -LiteralPath (Join-Path $webDir $asset) -Algorithm SHA256).Hash) {
            throw "Rebuild Web to update $asset"
        }
    }
    $webZip = Join-Path $dist "$WebBuild.zip"
    $outputs += $webZip
}
# Clean source builds may omit the historical collection. A bundled copy
# must include exactly the book and illustrations of this release.
$book = Join-Path $root 'out/guides/index.html'
if (Test-Path -LiteralPath $book -PathType Leaf) {
    $indexHash = (Get-FileHash -LiteralPath $book -Algorithm SHA256).Hash
    $html = [IO.File]::ReadAllText($book)
    $known = @{}
    foreach ($image in [regex]::Matches($html, '[a-f0-9]{64}\.(?:jpg|png)')) { $known[$image.Value] = 1 }
    if ($known.Count -eq 0) { throw 'Missing guide pictures' }
    foreach ($product in $products) {
        $folder = Join-Path $product 'guides'
        if ((Get-FileHash -LiteralPath (Join-Path $folder 'index.html') -Algorithm SHA256).Hash -ne $indexHash) {
            throw "Mismatched guide index in $product"
        }
        $images = @(Get-ChildItem -LiteralPath (Join-Path $folder 'images') -Force)
        if ($images.Count -ne $known.Count) { throw "Incomplete collection in $product" }
        foreach ($image in $images) {
            if (!$known.ContainsKey($image.Name) -or $image.PSIsContainer -or ($image.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
                (Get-FileHash -LiteralPath $image.FullName -Algorithm SHA256).Hash -ne $image.BaseName) {
                throw "Unexpected illustration: $($image.FullName)"
            }
        }
    }
    Write-Host "Verified $($known.Count) guide images in $($products.Count) distributions"
}
if ($CheckOnly) {
    Write-Host "Verified the components, campaigns and pack examples for NP $version"
    return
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

$platform = [ordered]@{}
Add-NPArchiveTree $platform $platformDir $PlatformBuild $false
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
$lines = @(Write-NPArchive $platform $platformZip
           Write-NPArchive $windows $winZip
           Write-NPArchive $maker $makerZip
           Write-NPArchive $source $srcZip
           if ($WebBuild) { Write-NPArchive $web $webZip })
$lines | Set-Content -LiteralPath $checks -Encoding ASCII -NoNewline:$false
$lines
if (!$Stage) {
    $parts = @($PlatformBuild, $MakerBuild, $Build)
    if ($WebBuild) { $parts += $WebBuild }
    & node (Join-Path $PSScriptRoot 'dist.mjs') --record @parts
    if ($LASTEXITCODE -ne 0) { throw 'Verified archives written. Check dist history before cleanup.' }
}
