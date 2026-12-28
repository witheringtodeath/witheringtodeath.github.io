# witheringtodeath_

Projects by witheringtodeath_.

- **SongCSI**: a Mac and Windows app that finds the beat, the key and every chord in a song, writes out tabs for guitar, bass, piano and drums, shows them on the neck, and splits it into every instrument so you can play along. See `song-csi/`.
- **MScSM Co-op Radar**: a board of paid sustainability internships and co-ops in the GTA and remote in Canada, for the May–August 2027 work term. See `coop-radar/`.
- **Sustainability Brief**: daily sustainability news, Canada and International, updated every morning by a GitHub Action (`.github/workflows/daily-news.yml` runs `scripts/build_news.py`, which reads the feeds in `news/sources.json`). See `news/`.
- **UTM Building Savings Tracker**: do the energy savings from re-tuning UTM's 12 buildings persist? The NetLogo model, ported to run in the browser, with the Excel tracker and data files to download. See `savings-tracker/`. Model and guide by Nicolas Vargas Gonzalez (Lawson Climate Institute, Campus as a Living Lab); web version coded with Claude (Anthropic).

SongCSI is an independent project and isn't affiliated with CBS or the CSI television series.

---

## Publishing this site with GitHub Pages

1. **Create a GitHub account** at github.com if you don't have one. GitHub usernames can't contain underscores, so pick something like `witheringtodeath`.
2. **Create a repository** named exactly `<your-username>.github.io` (for example `witheringtodeath.github.io`). Make it **Public** and tick **Add a README file**.
3. **Upload the site.** In the repository click **Add file → Upload files**, drag in everything from this folder (`index.html`, `404.html`, `README.md` and the `assets`, `song-csi` and `coop-radar` folders), then click **Commit changes**.
4. **Turn on Pages.** Go to **Settings → Pages**. Under *Build and deployment* choose **Deploy from a branch**, branch **main**, folder **/ (root)**, then **Save**. After a minute or two the site is live at `https://<your-username>.github.io`.
5. **Attach the apps.** They are too big to live in the repository (GitHub's limit is 100 MB per file), so they go in a release:
   - Click **Releases → Create a new release** (on the repository's main page, right-hand side).
   - Tag: `v2.8.0`. Title: `SongCSI 2.8: See it on the neck, and tabs you can play`.
   - Drag in **`SongCSI-mac-arm64.zip`**, **`SongCSI-Setup-win-x64.exe`** and **`SongCSI-win-x64.zip`**. Keep those names: the site's Download buttons always point to these files in the newest release.
   - Click **Publish release**.

That's it. Share `https://<your-username>.github.io`.

### Using a different repository name or your own domain

The Download buttons work out the repository from the address. If you publish under another repository name it still works (`https://<user>.github.io/<repo>/`). With a custom domain, open `assets/site.js` and set `SITE_REPO = 'your-username/your-repo'`.

### Updating

- **New SongCSI version:** create a new release and attach the three new files. Also update the version line in `song-csi/index.html`.
- **New Co-op Radar list:** replace `coop-radar/index.html` with a new snapshot of the board.
- **Savings Tracker:** the page reads its guide from the Info tab of `savings-tracker/UTM_Savings_Tracker.nlogox`, and reads `buildings.csv`, `weather.csv` and `measured-rates.csv` from the same folder, like the NetLogo model. To update, upload the new files to `savings-tracker/`.

### If a Mac says the app is damaged

That message comes from the download quarantine on unsigned apps. In Terminal:

```
xattr -dr com.apple.quarantine "/Applications/SongCSI.app"
```

## Credits

SongCSI runs these open-source projects on the user's computer: Demucs (Meta AI Research, MIT), Beat This! (JKU Linz, MIT), BTC chord recognition (Park et al., MIT), Basic Pitch (Spotify, Apache 2.0), the guitar note model by Riley and colleagues (MIT), three.js (MIT) and Electron (MIT). The 3D guitar is by Maho_Itz and the bass by serefatilla (CC BY 4.0, adapted). Everything is listed in `THIRD-PARTY-NOTICES.md`. Typefaces: SIL Open Font License. Mascot drawn by witheringtodeath_.

## Sustainability Brief: how the daily update works

- Every morning at 9:30 UTC (before 6 a.m. in Toronto), GitHub runs `.github/workflows/daily-news.yml`. It reads the feeds in `news/sources.json`, writes `news/news.json` and publishes the site. It costs nothing and needs no keys.
- Settings → Pages → Source must be **GitHub Actions** for this to publish.
- To run it right away: **Actions → Daily news → Run workflow**.
- To add or remove a feed, edit `news/sources.json` (any RSS or Atom feed works).
- GitHub pauses scheduled workflows in repositories with no activity for 60 days. The daily commit of `news/news.json` counts as activity; if GitHub ever emails that it paused the workflow, open **Actions → Daily news → Enable workflow**.
