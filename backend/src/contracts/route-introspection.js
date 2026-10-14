function joinMountedPath(apiPrefix, basePath, routePath) {
  const suffix = routePath === '/' ? '' : routePath;
  return `${apiPrefix}${basePath}${suffix}`;
}

function listMountedEndpoints(apiPrefix, routeMounts) {
  const endpoints = [];

  for (const { basePath, router } of routeMounts) {
    let authentication = 'PUBLIC';
    const globalRoles = new Set();

    for (const layer of router.stack) {
      if (!layer.route) {
        if (layer.handle.contractAuthentication) {
          authentication = layer.handle.contractAuthentication;
        }

        for (const role of layer.handle.contractRoles || []) {
          globalRoles.add(role);
        }

        continue;
      }

      const routePaths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      const methods = Object.entries(layer.route.methods)
        .filter(([, enabled]) => enabled)
        .map(([method]) => method.toUpperCase());
      const routeRoles = new Set(globalRoles);
      let routeAuthentication = authentication;
      let idempotencyRequired = false;

      for (const routeLayer of layer.route.stack) {
        routeAuthentication = routeLayer.handle.contractAuthentication || routeAuthentication;
        for (const role of routeLayer.handle.contractRoles || []) {
          routeRoles.add(role);
        }

        idempotencyRequired ||= Boolean(routeLayer.handle.contractIdempotencyRequired);
      }

      for (const routePath of routePaths) {
        for (const method of methods) {
          endpoints.push({
            method,
            path: joinMountedPath(apiPrefix, basePath, routePath),
            authentication: routeAuthentication,
            roles: [...routeRoles],
            idempotencyRequired
          });
        }
      }
    }
  }

  return endpoints;
}

module.exports = {
  joinMountedPath,
  listMountedEndpoints
};
