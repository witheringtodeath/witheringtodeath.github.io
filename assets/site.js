// witheringtodeath_ projects: download links and gentle reveal-on-scroll.
(function () {
  // SongCSI and Maloca Tracker each have their own releases in this repository. The buttons look for the newest release
  // that holds that app's files, so it doesn't matter which one GitHub calls Latest. Until GitHub answers they point to these:
  // On github.io the user and repository come from the address; set SITE_REPO ("user/repo") if you use your own domain.
  var SITE_REPO = '';
  var ASSET = 'SongCSI-mac-arm64.zip', CSI = '/releases/download/v2.8/', MALOCA = '/releases/download/maloca-v1.2/';
  function repo() {
    if (SITE_REPO) return SITE_REPO;
    var host = location.hostname;
    if (!/\.github\.io$/i.test(host)) return '';
    var user = host.split('.')[0], first = location.pathname.split('/').filter(Boolean)[0] || '';
    var isPage = !first || first === 'song-csi' || first === 'coop-radar' || first === 'savings-tracker' || first === 'news' || first === 'ssm1030' || first === 'maloca-tracker' || /\.html?$/i.test(first);
    return user + '/' + (isPage ? user + '.github.io' : first);
  }
  var r = repo();
  document.querySelectorAll('[data-download]').forEach(function (a) {
    if (r) {
      a.href = 'https://github.com/' + r + CSI + ASSET;
    } else {
      a.title = 'The download link works once the site is on GitHub Pages with a release attached.';
    }
  });
  var WIN = { exe: 'SongCSI-Setup-win-x64.exe', zip: 'SongCSI-win-x64.zip' };
  document.querySelectorAll('[data-download-win]').forEach(function (a) { if (r) a.href = 'https://github.com/' + r + CSI + WIN.exe; });
  document.querySelectorAll('[data-download-win-zip]').forEach(function (a) { if (r) a.href = 'https://github.com/' + r + CSI + WIN.zip; });
  if (r) [['[data-maloca-mac]', 'Maloca-Tracker-Mac.zip'], ['[data-maloca-win]', 'Maloca-Tracker-Setup.exe'], ['[data-maloca-pdf]', 'How-to-install-Maloca-Tracker.pdf']].forEach(function (p) { document.querySelectorAll(p[0]).forEach(function (a) { a.href = 'https://github.com/' + r + MALOCA + p[1]; }); });
  // The newest files of each app, whatever the release is called. If GitHub doesn't answer, the links above stay.
  if (r && window.fetch) fetch('https://api.github.com/repos/' + r + '/releases?per_page=100').then(function (x) { return x.ok ? x.json() : null; }).then(function (all) {
    var newest = function (app, files) {
      var rel = (all || []).filter(function (x) { return !x.draft && (x.assets || []).some(function (f) { return app.test(f.name); }); })[0]; if (!rel) return;
      files.forEach(function (p) {
        var f = rel.assets.filter(function (f) { return p[1].test(f.name); })[0], u = p[1].test('page') ? rel.html_url : f && f.browser_download_url;
        if (u) document.querySelectorAll(p[0]).forEach(function (a) { a.href = u; });
      });
    };
    newest(/^song[ ._-]?csi.*\.(zip|exe)$/i, [['[data-download]', /^song.*mac.*\.zip$/i], ['[data-download-win]', /^song.*win.*\.exe$/i], ['[data-download-win-zip]', /^song.*win.*\.zip$/i]]);
    newest(/^maloca.*\.(zip|exe)$/i, [['[data-maloca-mac]', /^maloca.*mac.*\.zip$/i], ['[data-maloca-win]', /^maloca.*\.exe$/i], ['[data-maloca-pdf]', /maloca.*\.pdf$/i], ['[data-maloca-page]', /^page$/]]);
  }).catch(function () {});
  // on a Windows PC, the Windows download is the main button
  if (/Windows/i.test(navigator.userAgent)) document.querySelectorAll('[data-download-win]').forEach(function (w) {
    var row = w.parentNode, mac = row && row.querySelector('[data-download]');
    if (!mac || !mac.classList.contains('primary')) return;
    mac.classList.remove('primary'); w.classList.add('primary'); row.insertBefore(w, mac);
  });
  document.querySelectorAll('[data-releases]').forEach(function (a) { a.href = r ? 'https://github.com/' + r + '/releases' : '#get-it'; });

  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }); }, { rootMargin: '0px 0px -8% 0px' });
    document.querySelectorAll('.reveal').forEach(function (el) { io.observe(el); });
  } else document.querySelectorAll('.reveal').forEach(function (el) { el.classList.add('in'); });
})();
