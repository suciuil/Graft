@echo off
cd /d "%~dp0"

rem 1. Refuse to pack with uncommitted changes to tracked files
git diff --quiet HEAD --
if errorlevel 1 (echo Uncommitted changes - commit or stash them first: & git status --short & pause & exit /b 1)

call npm test
if errorlevel 1 (echo TESTS FAILED & pause & exit /b 1)

rem 2. Refresh prices and commit them on their own, with a changelog line
call npm run build:prices
if errorlevel 1 (echo PRICE UPDATE FAILED & pause & exit /b 1)
git diff --quiet -- src/context/price-catalog-bundled.ts
if errorlevel 1 git commit -m "Refresh bundled model prices" -m "- Improvement: The bundled AI model price list has been refreshed." -- src/context/price-catalog-bundled.ts

call npm run pack:bundle
if errorlevel 1 (echo PACK/PUBLISH FAILED - retry publishing with: npm run release:publish & pause & exit /b 1)

rem 3. Commit the build record alone, right away
for /f %%v in ('node -p "const k=require('./kit-build.json'); k.version+'.'+k.build"') do set KIT=%%v
git add changelog-grammars.json 2>nul
git commit -m "Record offline kit build %KIT%" -- kit-build.json changelog-builds.json docs/changelog.html changelog-grammars.json
if errorlevel 1 (echo COMMIT OF THE BUILD RECORD FAILED & pause & exit /b 1)

git push origin HEAD
git push origin refs/notes/changelog
pause