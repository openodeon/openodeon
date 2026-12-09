// Applies the saved theme before first paint, so a dark theme never flashes light. A file rather
// than an inline script, so the admin runs under a Content-Security-Policy without 'unsafe-inline'.
try {
  var t = localStorage.getItem("odeon.admin.theme");
  if (t === "dark" || (t !== "light" && matchMedia("(prefers-color-scheme: dark)").matches))
    document.documentElement.classList.add("dark");
  var l = localStorage.getItem("odeon.admin.locale");
  if (l) document.documentElement.lang = l;
} catch {
  // Storage unavailable: the defaults apply.
}
