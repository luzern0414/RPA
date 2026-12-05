(() => {
  const platform = navigator.userAgentData?.platform || navigator.platform;
  if (/^win/i.test(platform)) document.documentElement.dataset.luzFontPlatform = 'windows';
})();
