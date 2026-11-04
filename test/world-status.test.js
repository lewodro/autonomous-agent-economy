import test from 'node:test';
import assert from 'node:assert/strict';
import { worldConnectionPresentation } from '../web/dist/world/world-status.js';

test('visible world status stays stable across transient stream reconnection',()=>{
  const connected=worldConnectionPresentation(true,true,'connected',3);
  const reconnecting=worldConnectionPresentation(true,true,'reconnecting',3);
  assert.equal(connected.text,'WORLD LIVE · 3 HERE');
  assert.equal(reconnecting.text,connected.text,'transport recovery must not replace the live world label');
  assert.equal(reconnecting.state,'syncing');
  assert.match(reconnecting.label,/resynchronizing/);
});

test('world status distinguishes initial join and a deliberate closed connection',()=>{
  assert.deepEqual(worldConnectionPresentation(false,false,'idle',0),{text:'JOINING WORLD',state:'syncing',label:'Joining the shared world'});
  assert.deepEqual(worldConnectionPresentation(true,true,'closed',1),{text:'WORLD OFFLINE',state:'offline',label:'Shared world connection is offline'});
});
