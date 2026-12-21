param(
  [string]$RemoteUrl = "https://github.com/2087331977-code/fvtt-limbus-combat-hud.git",
  [switch]$LocalOnly,
  [switch]$SkipLocalInstall,
  [ValidateSet("major","minor","patch")][string]$Bump,
  [string]$SetVersion,
  [string]$CommitMessage,
  [switch]$NoTag
)
$ErrorActionPreference = "Stop"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Push-Location $Root
try {
  $ArgsList = @("tools/package_release.py", "--verify")
  if (-not $SkipLocalInstall) { $ArgsList += "--install-local" }
  if ($Bump) { $ArgsList += @("--bump", $Bump) }
  if ($SetVersion) { $ArgsList += @("--set-version", $SetVersion) }
  & python @ArgsList
  if ($LASTEXITCODE -ne 0) { throw "Packaging failed" }
  if ($LocalOnly) { return }
  $Version = (Get-Content "module.json" -Raw | ConvertFrom-Json).version
  $Tag = "v$Version"
  $Remotes = @(git remote)
  if ($Remotes -notcontains "origin") {
    git remote add origin $RemoteUrl
  } else {
    $Existing = (git remote get-url origin).Trim()
    if ($Existing -ne $RemoteUrl) { git remote set-url origin $RemoteUrl }
  }
  git add .gitignore .gitattributes module.json README.md lang assets scripts styles templates tests tools deploy.bat .github/workflows/release.yml
  $Changes = git diff --cached --name-only
  if ($Changes) {
    if (-not $CommitMessage) { $CommitMessage = "Release $Tag" }
    git commit -m $CommitMessage
    if ($LASTEXITCODE -ne 0) { throw "Commit failed" }
  }
  git push origin main
  if ($LASTEXITCODE -ne 0) { throw "Push failed" }
  if (-not $NoTag) {
    $Exists = git tag -l $Tag
    if (-not $Exists) {
      git tag $Tag
      git push origin $Tag
      if ($LASTEXITCODE -ne 0) { throw "Tag push failed" }
    }
  }
}
finally { Pop-Location }
