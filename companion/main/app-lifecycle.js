function claimSingleInstance({ app, allowMultipleInstances = false }) {
  if (allowMultipleInstances) {
    return true;
  }
  const acquired = app.requestSingleInstanceLock();
  if (!acquired) {
    app.quit();
  }
  return acquired;
}

function blenderAppBundlePath(blenderPath) {
  if (typeof blenderPath !== "string") {
    return "";
  }
  const match = blenderPath.match(/^(.*\.app)[/\\]Contents[/\\]MacOS[/\\][^/\\]+$/);
  return match?.[1] || "";
}

async function activateExistingBlender({ blenderPath, openPath, logger = console } = {}) {
  const appPath = blenderAppBundlePath(blenderPath);
  if (!appPath || typeof openPath !== "function") {
    return false;
  }
  try {
    const errorMessage = await openPath(appPath);
    if (errorMessage) {
      logger.warn?.(`[guided] Could not activate Blender: ${errorMessage}`);
      return false;
    }
    return true;
  } catch (error) {
    logger.warn?.(`[guided] Could not activate Blender: ${error.message}`);
    return false;
  }
}

function handleRelaunch({ isAddonConnected, activateBlender, recoverBlender }) {
  return isAddonConnected ? activateBlender() : recoverBlender();
}

module.exports = {
  activateExistingBlender,
  blenderAppBundlePath,
  claimSingleInstance,
  handleRelaunch,
};
