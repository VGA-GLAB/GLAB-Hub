import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AuthIdentity, CapabilityInvocationContext, CorpusCapability, CorpusContext } from '../corpus/server/hub/sdk.ts';
import { registerAttendanceMcp } from '../plugins/attendance/mcp-capabilities.ts';
import { createProject, dateInJst, recordAttendance, removeProjectMember, upsertProjectMember, type SqlDb } from '../plugins/data.ts';
import { registerEventsMcp } from '../plugins/events/mcp-capabilities.ts';
import type { EventRow } from '../plugins/events/store.ts';
import { registerProjectsMcp } from '../plugins/projects/mcp-capabilities.ts';
import { registerProfileMcp } from '../plugins/profile/index.ts';
import questModule from '../plugins/quests/index.ts';
import { createQuest } from '../plugins/quests/store.ts';
import { openTempDb } from './sqlite-fixture.ts';

const subject: AuthIdentity = { userId: 'member', externalId: 'external', role: 'member', isAdmin: false, projectKey: 'glab', displayName: null };

function capabilityFixture(db: SqlDb, moduleId: string) {
  const tools = new Map<string, CorpusCapability>();
  const ctx = { db, moduleId, registerCapability: (cap: CorpusCapability) => tools.set(cap.id, cap),
    registerRoute: () => {}, registerPanel: () => {} } as unknown as CorpusContext;
  const invocation = { db, identity: subject } as CapabilityInvocationContext;
  return { ctx, call: async (id: string, input: Record<string, unknown> = {}) => {
    const tool = tools.get(id);
    assert.ok(tool?.readOnly);
    return tool.invoke(input, invocation);
  } };
}

function approve(db: SqlDb): void {
  db.prepare("INSERT INTO glab_admission (user_id, requested_at, status) VALUES (?, 1, 'approved')").run(subject.userId);
}

test('attendance and quest capabilities bind private reads to the authenticated subject', async t => {
  const { db, close } = openTempDb('glab-mcp-own-');
  t.after(close);
  approve(db);
  const now = Date.now();
  for (const userId of [subject.userId, 'other']) {
    recordAttendance(db, { userId, facilityId: userId, date: dateInJst(now), checkedInAt: now, source: 'manual' });
    createQuest(db, userId, userId, { title: 'Quest', description: 'Details', period: 'December', conditions: 'Terms',
      contactType: 'text', contact: userId, projectId: null, category: 'team' }, now);
  }
  const attendance = capabilityFixture(db, 'attendance');
  registerAttendanceMcp(attendance.ctx);
  const result = await attendance.call('own_history') as { attendance: Array<{ facilityId: string }> };
  assert.deepEqual(result.attendance.map(row => row.facilityId), [subject.userId]);
  await assert.rejects(attendance.call('own_history', { userId: 'other' }), /invalid_tool_arguments/);
  const quests = capabilityFixture(db, 'quests');
  await questModule.setup(quests.ctx);
  const own = await quests.call('own_list') as { quests: Array<{ owner_id: string }> };
  assert.deepEqual(own.quests.map(row => row.owner_id), [subject.userId]);
  assert.deepEqual(await quests.call('published_list'), { quests: [] });
  await assert.rejects(quests.call('own_list', { userId: 'other' }), /invalid_tool_arguments/);
  db.prepare("UPDATE glab_admission SET status = 'rejected' WHERE user_id = ?").run(subject.userId);
  await assert.rejects(attendance.call('own_history'), /glab_approval_required/);
});

test('project details hide private fields immediately after current membership is removed', async t => {
  const { db, close } = openTempDb('glab-mcp-project-');
  t.after(close);
  approve(db);
  const project = createProject(db, { name: 'Game', description: 'Internal', repoUrl: 'https://example.test/private' });
  const projects = capabilityFixture(db, 'projects');
  registerProjectsMcp(projects.ctx);
  const summary = { id: project.id, name: project.name, status: 'active' };
  assert.deepEqual(await projects.call('list'), { projects: [summary] });
  const detail = () => projects.call('detail', { projectId: project.id });
  assert.deepEqual(await detail(), { project: summary });
  upsertProjectMember(db, project.id, subject.userId, 'member');
  assert.deepEqual(await detail(), { project: { ...summary, description: project.description, repoUrl: project.repo_url } });
  removeProjectMember(db, project.id, subject.userId);
  assert.deepEqual(await detail(), { project: summary });
  db.prepare("UPDATE glab_project SET status = 'paused' WHERE id = ?").run(project.id);
  assert.deepEqual(await detail(), { project: null });
});

test('events use current audience roles and recheck admission after the store read', async t => {
  const { db, close } = openTempDb('glab-mcp-events-');
  t.after(close);
  approve(db);
  const event = { id: 1, title: 'Staff only', body: null, starts_at: 500, ends_at: null, location: null,
    audience_roles: '["staff"]', created_by: 'organizer' } as EventRow;
  const events = capabilityFixture(db, 'events');
  let revokeDuringRead = false;
  registerEventsMcp(events.ctx, async () => {
    if (revokeDuringRead) db.prepare("UPDATE glab_admission SET status = 'rejected' WHERE user_id = ?").run(subject.userId);
    return [event];
  });
  assert.deepEqual(await events.call('list'), { events: [] });
  db.prepare("INSERT INTO glab_role_def (key, label, sort) VALUES ('staff', 'Staff', 1)").run();
  db.prepare("INSERT INTO glab_member_role (user_id, role, created_at) VALUES (?, 'staff', 1)").run(subject.userId);
  const result = await events.call('list') as { events: Array<{ title: string }> };
  assert.deepEqual(result.events.map(row => row.title), [event.title]);
  revokeDuringRead = true;
  await assert.rejects(events.call('list'), /glab_approval_required/);
});

test('profile capability requests the verified subject and returns only summary fields', async t => {
  const { db, close } = openTempDb('glab-mcp-profile-');
  t.after(close);
  approve(db);
  const profile = capabilityFixture(db, 'profile');
  const requested: string[] = [];
  registerProfileMcp(profile.ctx, {
    async getUserData(userId, projectKey) {
      requested.push(userId);
      assert.equal(projectKey, 'glab');
      return { name: 'Member', role_title: 'Role', department_name: 'Department', nickname: 'Nick', grade: '3' };
    },
  });
  await assert.rejects(profile.call('self', { userId: 'other' }), /invalid_tool_arguments/);
  assert.deepEqual(requested, []);
  assert.deepEqual(await profile.call('self'), { profile: { name: 'Member', roleTitle: 'Role', departmentName: 'Department', nickname: 'Nick' } });
  assert.deepEqual(requested, [subject.userId]);
});
