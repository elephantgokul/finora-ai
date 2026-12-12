const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const UUID_VALUE = new RegExp('^' + UUID + '$', 'i');

export function isWorkspaceDocumentPath(path, workspaceId) {
  if (typeof path !== 'string' || typeof workspaceId !== 'string' || !UUID_VALUE.test(workspaceId)) return false;
  if (path.includes('..') || path.includes('//') || path.includes('\\')) return false;
  const escapedWorkspaceId = workspaceId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const expectedPath = new RegExp('^' + escapedWorkspaceId + '/' + UUID + '/' + UUID + '-[A-Za-z0-9._-]+$', 'i');
  return expectedPath.test(path);
}
