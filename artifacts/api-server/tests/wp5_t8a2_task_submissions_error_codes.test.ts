import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import bcrypt from 'bcryptjs';
import prisma from '../src/utils/prismaClient';
import { generateAccessToken } from '../src/utils/jwt.utils';
import app from '../src/app';

const FIXED_DUE_DATE = new Date('2099-01-01T00:00:00.000Z');
const FIXED_DELETED_AT = new Date('2026-01-01T00:00:00.000Z');

test('WP5-T8a2: GET /api/tasks/:id/submissions returns stable machine-readable error codes', async (t) => {
  const SUFFIX = `t8a2_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
  let server: http.Server | null = null;
  let baseUrl = '';

  const tracked = {
    taskIds: [] as number[],
    doctorIds: [] as number[],
    courseIds: [] as number[],
    userIds: [] as number[],
    departmentIds: [] as number[],
    collegeIds: [] as number[],
  };

  try {
    server = http.createServer(app);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}/api`;

    const collegeA = await prisma.college.create({
      data: { name: `ColA_${SUFFIX}` },
    });
    tracked.collegeIds.push(collegeA.id);

    const collegeB = await prisma.college.create({
      data: { name: `ColB_${SUFFIX}` },
    });
    tracked.collegeIds.push(collegeB.id);

    const deptA = await prisma.department.create({
      data: { name: `DeptA_${SUFFIX}`, collegeId: collegeA.id },
    });
    tracked.departmentIds.push(deptA.id);

    const deptB = await prisma.department.create({
      data: { name: `DeptB_${SUFFIX}`, collegeId: collegeA.id },
    });
    tracked.departmentIds.push(deptB.id);

    const deptOtherCollege = await prisma.department.create({
      data: { name: `DeptOther_${SUFFIX}`, collegeId: collegeB.id },
    });
    tracked.departmentIds.push(deptOtherCollege.id);

    async function makeUser(
      role: 'SUPER_ADMIN' | 'DOCTOR' | 'COLLEGE_ADMIN' | 'DEPARTMENT_ADMIN',
      scope: {
        collegeId?: number | null;
        departmentId?: number | null;
        managedCollegeId?: number | null;
        managedDepartmentId?: number | null;
      } = {}
    ) {
      const passwordHash = await bcrypt.hash(crypto.randomUUID(), 4);
      const uniqueTag = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
      const user = await prisma.user.create({
        data: {
          email: `${role.toLowerCase()}_${uniqueTag}@test.unicore`,
          password: passwordHash,
          role,
          collegeId: scope.collegeId ?? null,
          departmentId: scope.departmentId ?? null,
          managedCollegeId: scope.managedCollegeId ?? null,
          managedDepartmentId: scope.managedDepartmentId ?? null,
          isActive: true,
        },
      });
      tracked.userIds.push(user.id);
      return user;
    }

    const creatorDocUser = await makeUser('DOCTOR', {
      collegeId: collegeA.id,
      departmentId: deptA.id,
    });
    const creatorDoctor = await prisma.doctor.create({
      data: {
        userId: creatorDocUser.id,
        firstName: 'Creator',
        lastName: SUFFIX,
        doctorId: `DOC_CR_${SUFFIX}`,
        departmentId: deptA.id,
      },
    });
    tracked.doctorIds.push(creatorDoctor.id);
    const creatorDoctorToken = generateAccessToken(
      creatorDocUser.id,
      creatorDocUser.tokenVersion
    );

    const otherDocUser = await makeUser('DOCTOR', {
      collegeId: collegeA.id,
      departmentId: deptA.id,
    });
    const otherDoctor = await prisma.doctor.create({
      data: {
        userId: otherDocUser.id,
        firstName: 'Other',
        lastName: SUFFIX,
        doctorId: `DOC_OT_${SUFFIX}`,
        departmentId: deptA.id,
      },
    });
    tracked.doctorIds.push(otherDoctor.id);
    const otherDoctorToken = generateAccessToken(
      otherDocUser.id,
      otherDocUser.tokenVersion
    );

    const doctorWithoutProfileUser = await makeUser('DOCTOR', {
      collegeId: collegeA.id,
      departmentId: deptA.id,
    });
    const doctorWithoutProfileToken = generateAccessToken(
      doctorWithoutProfileUser.id,
      doctorWithoutProfileUser.tokenVersion
    );

    const unscopedCollegeAdmin = await makeUser('COLLEGE_ADMIN', {});
    const unscopedCollegeAdminToken = generateAccessToken(
      unscopedCollegeAdmin.id,
      unscopedCollegeAdmin.tokenVersion
    );

    const otherCollegeAdmin = await makeUser('COLLEGE_ADMIN', {
      collegeId: collegeB.id,
      managedCollegeId: collegeB.id,
    });
    const otherCollegeAdminToken = generateAccessToken(
      otherCollegeAdmin.id,
      otherCollegeAdmin.tokenVersion
    );

    const otherDepartmentAdmin = await makeUser('DEPARTMENT_ADMIN', {
      collegeId: collegeA.id,
      departmentId: deptB.id,
      managedDepartmentId: deptB.id,
    });
    const otherDepartmentAdminToken = generateAccessToken(
      otherDepartmentAdmin.id,
      otherDepartmentAdmin.tokenVersion
    );

    const course = await prisma.course.create({
      data: {
        name: `Course_${SUFFIX}`,
        courseCode: `C_${SUFFIX}`,
        departmentId: deptA.id,
        credits: 3,
        year: 1,
        semester: 1,
        isPublished: true,
      },
    });
    tracked.courseIds.push(course.id);

    const activeTask = await prisma.task.create({
      data: {
        title: `ActiveTask_${SUFFIX}`,
        description: 'Task for submissions error code verification',
        courseId: course.id,
        doctorId: creatorDoctor.id,
        dueDate: FIXED_DUE_DATE,
        maxScore: 100,
        academicYear: 2026,
        semester: 1,
      },
    });
    tracked.taskIds.push(activeTask.id);

    const deletedTask = await prisma.task.create({
      data: {
        title: `DeletedTask_${SUFFIX}`,
        description: 'Soft-deleted task for 404 error code verification',
        courseId: course.id,
        doctorId: creatorDoctor.id,
        dueDate: FIXED_DUE_DATE,
        maxScore: 100,
        academicYear: 2026,
        semester: 1,
        isDeleted: true,
        deletedAt: FIXED_DELETED_AT,
      },
    });
    tracked.taskIds.push(deletedTask.id);

    await t.test('200 OK for task creator doctor (fixture sanity check)', async () => {
      const res = await fetch(`${baseUrl}/tasks/${activeTask.id}/submissions`, {
        headers: { Authorization: `Bearer ${creatorDoctorToken}` },
      });
      assert.equal(res.status, 200);
      const body: any = await res.json();
      assert.equal(body?.success, true);
      assert.ok(Array.isArray(body?.data?.rows));
    });

    await t.test('404 TASK_NOT_FOUND for nonexistent task ID', async () => {
      const res = await fetch(`${baseUrl}/tasks/999999999/submissions`, {
        headers: { Authorization: `Bearer ${creatorDoctorToken}` },
      });
      assert.equal(res.status, 404);
      const body: any = await res.json();
      assert.equal(body?.code, 'TASK_NOT_FOUND');
      assert.equal(body?.message, 'Task not found');
    });

    await t.test('404 TASK_NOT_FOUND for soft-deleted task', async () => {
      const res = await fetch(`${baseUrl}/tasks/${deletedTask.id}/submissions`, {
        headers: { Authorization: `Bearer ${creatorDoctorToken}` },
      });
      assert.equal(res.status, 404);
      const body: any = await res.json();
      assert.equal(body?.code, 'TASK_NOT_FOUND');
      assert.equal(body?.message, 'Task not found');
    });

    await t.test('403 TASK_DOCTOR_PROFILE_REQUIRED for DOCTOR user without doctor profile', async () => {
      const res = await fetch(`${baseUrl}/tasks/${activeTask.id}/submissions`, {
        headers: { Authorization: `Bearer ${doctorWithoutProfileToken}` },
      });
      assert.equal(res.status, 403);
      const body: any = await res.json();
      assert.equal(body?.code, 'TASK_DOCTOR_PROFILE_REQUIRED');
      assert.equal(body?.message, 'Only doctors can perform this action');
    });

    await t.test('403 TASK_CREATOR_REQUIRED for another doctor who did not create the task', async () => {
      const res = await fetch(`${baseUrl}/tasks/${activeTask.id}/submissions`, {
        headers: { Authorization: `Bearer ${otherDoctorToken}` },
      });
      assert.equal(res.status, 403);
      const body: any = await res.json();
      assert.equal(body?.code, 'TASK_CREATOR_REQUIRED');
      assert.equal(body?.message, 'Access denied: You did not create this task');
    });

    await t.test('403 TASK_SCOPE_ACCESS_DENIED for fail-closed admin with no assigned scope', async () => {
      const res = await fetch(`${baseUrl}/tasks/${activeTask.id}/submissions`, {
        headers: { Authorization: `Bearer ${unscopedCollegeAdminToken}` },
      });
      assert.equal(res.status, 403);
      const body: any = await res.json();
      assert.equal(body?.code, 'TASK_SCOPE_ACCESS_DENIED');
      assert.equal(body?.message, 'Access denied');
    });

    await t.test('403 TASK_SCOPE_ACCESS_DENIED for COLLEGE_ADMIN outside task college scope', async () => {
      const res = await fetch(`${baseUrl}/tasks/${activeTask.id}/submissions`, {
        headers: { Authorization: `Bearer ${otherCollegeAdminToken}` },
      });
      assert.equal(res.status, 403);
      const body: any = await res.json();
      assert.equal(body?.code, 'TASK_SCOPE_ACCESS_DENIED');
      assert.equal(body?.message, 'Access denied');
    });

    await t.test('403 TASK_SCOPE_ACCESS_DENIED for DEPARTMENT_ADMIN outside task department scope', async () => {
      const res = await fetch(`${baseUrl}/tasks/${activeTask.id}/submissions`, {
        headers: { Authorization: `Bearer ${otherDepartmentAdminToken}` },
      });
      assert.equal(res.status, 403);
      const body: any = await res.json();
      assert.equal(body?.code, 'TASK_SCOPE_ACCESS_DENIED');
      assert.equal(body?.message, 'Access denied');
    });
  } finally {
    if (server) {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }

    if (tracked.taskIds.length > 0) {
      await prisma.task
        .deleteMany({ where: { id: { in: tracked.taskIds } } })
        .catch(() => {});
    }
    if (tracked.doctorIds.length > 0) {
      await prisma.doctor
        .deleteMany({ where: { id: { in: tracked.doctorIds } } })
        .catch(() => {});
    }
    if (tracked.courseIds.length > 0) {
      await prisma.course
        .deleteMany({ where: { id: { in: tracked.courseIds } } })
        .catch(() => {});
    }
    if (tracked.userIds.length > 0) {
      await prisma.user
        .deleteMany({ where: { id: { in: tracked.userIds } } })
        .catch(() => {});
    }
    if (tracked.departmentIds.length > 0) {
      await prisma.department
        .deleteMany({ where: { id: { in: tracked.departmentIds } } })
        .catch(() => {});
    }
    if (tracked.collegeIds.length > 0) {
      await prisma.college
        .deleteMany({ where: { id: { in: tracked.collegeIds } } })
        .catch(() => {});
    }
  }
});
