let fullscreenAdActive = false;
let lastFullscreenAdClosedAt = 0;

export const markFullscreenAdStarted = () => {
  fullscreenAdActive = true;
};

export const markFullscreenAdClosed = () => {
  fullscreenAdActive = false;
  lastFullscreenAdClosedAt = Date.now();
};

export const isFullscreenAdActive = () => fullscreenAdActive;

export const isFullscreenAdRecentlyActive = (cooldownMs = 15000) => {
  if (fullscreenAdActive) return true;
  if (!lastFullscreenAdClosedAt) return false;
  return Date.now() - lastFullscreenAdClosedAt < cooldownMs;
};
