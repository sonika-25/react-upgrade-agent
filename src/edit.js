import path from "path";

export function backupFile(io, relPath) {
  const content = io.readText(relPath);
  return { relPath, content };
}

export function restoreFile(io, backup) {
  io.writeText(backup.relPath, backup.content);
}

export function editPackageJsonReactVersions(io, targetReactVersion) {
  const rel = "package.json";
  const backup = backupFile(io, rel);

  const pkg = io.readJson(rel);
  const deps = pkg.dependencies || {};
  const devDeps = pkg.devDependencies || {};

  // Update only these keys if present, else place in dependencies
  const hasReactInDeps = Object.prototype.hasOwnProperty.call(deps, "react");
  const hasReactInDev = Object.prototype.hasOwnProperty.call(devDeps, "react");
  const hasDomInDeps = Object.prototype.hasOwnProperty.call(deps, "react-dom");
  const hasDomInDev = Object.prototype.hasOwnProperty.call(devDeps, "react-dom");

  function setKey(key, value) {
    if (Object.prototype.hasOwnProperty.call(deps, key)) deps[key] = value;
    else if (Object.prototype.hasOwnProperty.call(devDeps, key)) devDeps[key] = value;
    else deps[key] = value; // default to dependencies
  }

  setKey("react", targetReactVersion);
  setKey("react-dom", targetReactVersion);

  pkg.dependencies = deps;
  pkg.devDependencies = devDeps;

  // Write back with formatting
  io.writeText(rel, JSON.stringify(pkg, null, 2) + "\n");

  return { backup, changedKeys: ["react", "react-dom"], targetReactVersion };
}
