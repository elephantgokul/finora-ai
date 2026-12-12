import test from 'node:test';
import assert from 'node:assert/strict';
import { isWorkspaceDocumentPath } from '../supabase/functions/_shared/paths.js';

const workspaceId = '11111111-1111-4111-8111-111111111111';
const uploaderId = '22222222-2222-4222-8222-222222222222';
const fileId = '33333333-3333-4333-8333-333333333333';

test('workspace document path accepts the expected UUID/uploader/file layout', () => {
  assert.equal(isWorkspaceDocumentPath(workspaceId + '/' + uploaderId + '/' + fileId + '-invoice.pdf', workspaceId), true);
});

test('workspace document path rejects another workspace and malformed segments', () => {
  assert.equal(isWorkspaceDocumentPath(workspaceId + '/' + uploaderId + '/' + fileId + '-invoice.pdf', '44444444-4444-4444-8444-444444444444'), false);
  assert.equal(isWorkspaceDocumentPath(workspaceId + '/not-a-user/' + fileId + '-invoice.pdf', workspaceId), false);
});

test('workspace document path rejects traversal, repeated separators and backslashes', () => {
  assert.equal(isWorkspaceDocumentPath(workspaceId + '/' + uploaderId + '/../' + fileId + '-invoice.pdf', workspaceId), false);
  assert.equal(isWorkspaceDocumentPath(workspaceId + '//' + uploaderId + '/' + fileId + '-invoice.pdf', workspaceId), false);
  assert.equal(isWorkspaceDocumentPath(workspaceId + '\\' + uploaderId + '/' + fileId + '-invoice.pdf', workspaceId), false);
  assert.equal(isWorkspaceDocumentPath(workspaceId + '/' + uploaderId + '/' + fileId + '-in..voice.pdf', workspaceId), false);
});
