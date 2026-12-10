const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { listen } = require('../src/http/listen');

test('listen resolves with a bound server on a free port', async () => {
  const app = express();
  app.get('/ping', (req, res) => res.send('pong'));
  const server = await listen(app, 0);
  try {
    const { port } = server.address();
    assert.ok(port > 0);
    const res = await fetch(`http://127.0.0.1:${port}/ping`);
    assert.equal(await res.text(), 'pong');
  } finally {
    server.close();
  }
});

test('listen rejects with EADDRINUSE when the port is already taken', async () => {
  const first = await listen(express(), 0);
  try {
    const { port } = first.address();
    await assert.rejects(listen(express(), port), (err) => err.code === 'EADDRINUSE');
  } finally {
    first.close();
  }
});
