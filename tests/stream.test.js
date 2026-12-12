import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildStream, splitToken, delayFor, pivotIndex, splitAtPivot, isSentenceEnd, floorIndex } from '../src/stream.js';

test('buildStream tracks paragraphs and chapters', () => {
  const s = buildStream([
    { title: 'One', paragraphs: ['Hello there world.', 'Second para.'] },
    { title: 'Two', paragraphs: ['Last one.'] },
  ]);
  assert.deepEqual(s.words, ['Hello', 'there', 'world.', 'Second', 'para.', 'Last', 'one.']);
  assert.deepEqual(s.paraStarts, [0, 3, 5]);
  assert.deepEqual(s.chapterStarts, [0, 5]);
  assert.deepEqual(s.chapterTitles, ['One', 'Two']);
});

test('dashes split words but stay attached', () => {
  assert.deepEqual(splitToken('one—two'), ['one—', 'two']);
  assert.deepEqual(splitToken('—Hello'), ['—Hello']);
  assert.deepEqual(splitToken('end—'), ['end—']);
  assert.deepEqual(splitToken('—'), ['—']);
});

test('very long words are chunked with hyphens', () => {
  const parts = splitToken('Pneumonoultramicroscopicsilicovolcanoconiosis');
  assert.ok(parts.length >= 3);
  assert.ok(parts.every((p) => p.length <= 15));
  assert.equal(parts.map((p) => p.replace(/-$/, '')).join(''), 'Pneumonoultramicroscopicsilicovolcanoconiosis');
  assert.deepEqual(splitToken('state-of-the-art-machine-learning-pipeline'), ['state-of-the-', 'art-machine-', 'learning-', 'pipeline']);
});

test('sentence ends ignore common abbreviations and initials', () => {
  assert.ok(isSentenceEnd('done.'));
  assert.ok(isSentenceEnd('really?"'));
  assert.ok(isSentenceEnd('wait…'));
  assert.ok(!isSentenceEnd('Mr.'));
  assert.ok(!isSentenceEnd('J.'));
  assert.ok(!isSentenceEnd('word,'));
});

test('delays scale with wpm and punctuation', () => {
  const s = { wpm: 300, adaptive: false, sentencePause: 1, paraPause: 2 };
  assert.equal(delayFor('word', s), 200);
  assert.equal(delayFor('word.', s), 400);
  assert.equal(delayFor('word,', s), 290);
  assert.equal(delayFor('word', s, true), 600);
  const a = { ...s, adaptive: true };
  assert.ok(delayFor('extraordinarily', a) > delayFor('house', a));
});

test('pivot sits on the optimal letter and skips leading punctuation', () => {
  assert.equal(pivotIndex('a'), 0);
  assert.equal(pivotIndex('read'), 1);
  assert.equal(pivotIndex('reading'), 2);
  assert.equal(pivotIndex('"Hello'), 2);
  assert.deepEqual(splitAtPivot('reading'), ['re', 'a', 'ding']);
});

test('floorIndex', () => {
  assert.equal(floorIndex([0, 5, 9], 7), 1);
  assert.equal(floorIndex([0, 5, 9], 9), 2);
  assert.equal(floorIndex([3], 1), -1);
});
