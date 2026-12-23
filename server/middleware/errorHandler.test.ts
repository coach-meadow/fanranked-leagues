import { test } from "node:test";
import assert from "node:assert/strict";
import type { Request, Response, NextFunction } from "express";
import { errorHandler, apiNotFound, type ErrorBody } from "./errorHandler";
import { AppError, badRequest } from "./asyncRoute";

function mockReq(id = "req-1"): Request {
  return { id, method: "GET", path: "/api/x" } as unknown as Request;
}

function mockRes(headersSent = false) {
  const captured = {
    status: null as number | null,
    body: null as ErrorBody | null,
    headers: {} as Record<string, string>,
  };
  const res = {
    headersSent,
    status(code: number) { captured.status = code; return this; },
    set(name: string, value: string) { captured.headers[name] = value; return this; },
    json(body: ErrorBody) { captured.body = body; return this; },
  } as unknown as Response;
  return { res, captured };
}

const silence = () => {
  const orig = console.error;
  console.error = () => {};
  return () => { console.error = orig; };
};

test("AppError 4xx: emits error+message, code, details, requestId", () => {
  const restore = silence();
  try {
    const err = badRequest("Invalid request body", "VALIDATION_ERROR", [{ path: "a", message: "Required" }]);
    const { res, captured } = mockRes();
    errorHandler(err, mockReq("abc"), res, (() => {}) as NextFunction);
    assert.equal(captured.status, 400);
    assert.deepEqual(captured.body, {
      error: "Invalid request body",
      message: "Invalid request body",
      code: "VALIDATION_ERROR",
      details: [{ path: "a", message: "Required" }],
      requestId: "abc",
    });
  } finally {
    restore();
  }
});

test("AppError 5xx: message is NOT exposed, code kept, details dropped", () => {
  const restore = silence();
  try {
    const err = new AppError(502, "upstream said: secret-host-name", "UPSTREAM", { host: "internal" });
    const { res, captured } = mockRes();
    errorHandler(err, mockReq(), res, (() => {}) as NextFunction);
    assert.equal(captured.status, 502);
    assert.equal(captured.body?.error, "Internal server error");
    assert.equal(captured.body?.message, "Internal server error");
    assert.equal(captured.body?.code, "UPSTREAM");
    assert.equal(captured.body?.details, undefined);
    assert.equal(captured.body?.requestId, "req-1");
  } finally {
    restore();
  }
});

test("plain Error: 500, generic message, code INTERNAL", () => {
  const restore = silence();
  try {
    const { res, captured } = mockRes();
    errorHandler(new Error("db connection string leaked"), mockReq(), res, (() => {}) as NextFunction);
    assert.equal(captured.status, 500);
    assert.deepEqual(captured.body, {
      error: "Internal server error",
      message: "Internal server error",
      code: "INTERNAL",
      requestId: "req-1",
    });
  } finally {
    restore();
  }
});

test("http-errors style (status + expose) is honored; garbage status falls back to 500", () => {
  const restore = silence();
  try {
    const bodyParser = Object.assign(new Error("Unexpected token"), { status: 400, expose: true, type: "entity.parse.failed" });
    let ctx = mockRes();
    errorHandler(bodyParser, mockReq(), ctx.res, (() => {}) as NextFunction);
    assert.equal(ctx.captured.status, 400);
    assert.equal(ctx.captured.body?.error, "Unexpected token");
    assert.equal(ctx.captured.body?.code, undefined);

    const weird = Object.assign(new Error("x"), { status: 999 });
    ctx = mockRes();
    errorHandler(weird, mockReq(), ctx.res, (() => {}) as NextFunction);
    assert.equal(ctx.captured.status, 500);
    assert.equal(ctx.captured.body?.error, "Internal server error");
  } finally {
    restore();
  }
});

test("headersSent: delegates to next(err) without writing", () => {
  const restore = silence();
  try {
    const err = new Error("late");
    const { res, captured } = mockRes(true);
    let forwarded: unknown = null;
    errorHandler(err, mockReq(), res, ((e: unknown) => { forwarded = e; }) as NextFunction);
    assert.equal(forwarded, err);
    assert.equal(captured.status, null);
  } finally {
    restore();
  }
});

test("apiNotFound: 404 JSON with requestId and no-store", () => {
  const { res, captured } = mockRes();
  apiNotFound(mockReq("nf"), res, (() => {}) as NextFunction);
  assert.equal(captured.status, 404);
  assert.equal(captured.headers["Cache-Control"], "no-store");
  assert.deepEqual(captured.body, { error: "Not found", message: "Not found", code: "NOT_FOUND", requestId: "nf" });
});
