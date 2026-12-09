# FFmpeg and FFprobe setup (Windows)

The app uses FFmpeg to create still-photo motion, add narration and captions, and assemble the final vertical reel. It uses FFprobe to inspect media duration. They are two command-line programs included in the same FFmpeg build; installing FFmpeg normally gives you both.

## Check whether they are installed

Open a new PowerShell window and run:

```powershell
Get-Command ffmpeg
Get-Command ffprobe
ffmpeg -version
ffprobe -version
```

If both `Get-Command` calls return a path and both version commands print a version, Windows can find the programs through `PATH`.

The build also needs H.264 encoding and subtitle rendering. Check those features with:

```powershell
ffmpeg -encoders | Select-String libx264
ffmpeg -filters | Select-String subtitles
```

The first command should list `libx264`; the second should list the `subtitles` filter. The project uses these for MP4 encoding and caption rendering.

### Current machine check

At the time this guide was added, both programs were already installed and available on `PATH` on this Windows machine. They resolve to the `bin` directory under the WinGet package folder named `yt-dlp.FFmpeg` in the current Windows user profile. The detected build was `N-127043-g5a54fcf75e` dated `2026-09-30`; it included `libx264`, `libass`, and the `subtitles` filter. This is Windows setup outside the project, not an npm dependency, and it is not downloaded by `npm run setup`.

## Install with WinGet

FFmpeg's download page links to Windows executable builds. Gyan's Windows builds page lists FFmpeg, FFprobe, and package-manager install options. In PowerShell, search first:

```powershell
winget search ffmpeg
```

For Gyan's full build, the listed install command is:

```powershell
winget install ffmpeg
```

If WinGet reports multiple matches, use the exact package ID shown by `winget search`:

```powershell
winget install --id <PACKAGE_ID_FROM_SEARCH> --exact
```

Close and reopen PowerShell after installation so it reloads the updated `PATH`, then repeat the checks above.

## Install from a Windows build archive

1. Open [FFmpeg's download page](https://ffmpeg.org/download.html) and follow its Windows executable builds link to a Windows build provider such as [Gyan's builds](https://www.gyan.dev/ffmpeg/builds/).
2. Download a full Windows build archive and extract it. The FFmpeg download page links to these builds; they are compiled binaries rather than the source-code archive.
3. Locate the extracted `bin` directory. It should contain both `ffmpeg.exe` and `ffprobe.exe`.
4. Add that `bin` directory to your Windows user `PATH`, or configure the project with the absolute executable paths as described below.
5. Reopen PowerShell and verify both commands and required features.

## Connect the programs to this project

The example configuration uses command names, which works when the FFmpeg `bin` directory is on `PATH`:

```dotenv
FFMPEG_PATH=ffmpeg
FFPROBE_PATH=ffprobe
```

These settings are in `backend/.env.example`. If you do not want to edit `PATH`, set them in your local, ignored `backend/.env` to the full paths instead:

```dotenv
FFMPEG_PATH=C:\Tools\ffmpeg\bin\ffmpeg.exe
FFPROBE_PATH=C:\Tools\ffmpeg\bin\ffprobe.exe
```

Replace `C:\Tools\ffmpeg\bin` with the directory where you extracted or installed the binaries. Keep both executables from the same build. Do not commit `backend/.env`.

From the project root, run:

```powershell
npm run doctor
```

The doctor invokes both configured programs with `-version` and reports whether they can be started. It does not check for `libx264` or the `subtitles` filter, so run the feature checks above as well.

## If PowerShell cannot find the command

- Confirm the `bin` directory—not the parent archive folder—is on `PATH`.
- Open a new PowerShell window after changing `PATH`.
- Run `Get-Command ffmpeg` and `Get-Command ffprobe` again.
- If the commands still are not found, use the absolute `FFMPEG_PATH` and `FFPROBE_PATH` settings in `backend/.env`.
- Run `npm run doctor` again to check that the backend can launch both programs.

## References

- [FFmpeg download page](https://ffmpeg.org/download.html) — official source page, with links to Windows executable builds.
- [Gyan's FFmpeg Windows builds](https://www.gyan.dev/ffmpeg/builds/) — compiled Windows packages and listed package-manager commands.
- [Microsoft WinGet install command](https://learn.microsoft.com/windows/package-manager/winget/install) — syntax for installing a selected package.
