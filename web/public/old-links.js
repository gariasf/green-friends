function openOldLinkInWebView() {
  if (/^#(k=|\/)/.test(location.hash)) location.replace('/app/' + location.hash);
}
openOldLinkInWebView();
addEventListener('hashchange', openOldLinkInWebView);
