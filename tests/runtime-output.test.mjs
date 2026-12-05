import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {protectOutput} from '../src/runtime-output.mjs';
test('a closed launcher output pipe cannot crash the GUI; unrelated output errors remain visible',()=>{
 const stream=new EventEmitter();protectOutput(stream);protectOutput(stream);
 assert.equal(stream.listenerCount('error'),1);
 assert.doesNotThrow(()=>stream.emit('error',Object.assign(Error('closed'),{code:'EPIPE'})));
 assert.throws(()=>stream.emit('error',Object.assign(Error('disk full'),{code:'ENOSPC'})),/disk full/);
});
