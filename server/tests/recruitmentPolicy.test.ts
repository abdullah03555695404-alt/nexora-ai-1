import test from 'node:test';
import assert from 'node:assert/strict';
import {isCandidateWithinFreeTierPolicy} from '../agents/recruitmentPolicy.ts';

const base={name:'Free provider',provider:'test',apiBaseUrl:'https://api.example.test',docsUrl:'https://docs.example.test',capabilities:['text'],estimatedCostMicros:0,dailyQuota:10,freeTier:true};

test('accepts only explicitly free candidates with zero cost and positive quota',()=>{
  assert.equal(isCandidateWithinFreeTierPolicy(base,0),true);
});
test('rejects candidates that are not explicitly marked free-tier',()=>{
  assert.equal(isCandidateWithinFreeTierPolicy({...base,freeTier:false},100),false);
});
test('rejects non-zero cost even when budget is positive',()=>{
  assert.equal(isCandidateWithinFreeTierPolicy({...base,estimatedCostMicros:1},100),false);
});
test('rejects invalid cost and quota values',()=>{
  assert.equal(isCandidateWithinFreeTierPolicy({...base,estimatedCostMicros:-1},100),false);
  assert.equal(isCandidateWithinFreeTierPolicy({...base,estimatedCostMicros:Number.NaN},100),false);
  assert.equal(isCandidateWithinFreeTierPolicy({...base,dailyQuota:0},100),false);
  assert.equal(isCandidateWithinFreeTierPolicy({...base,dailyQuota:1.5},100),false);
});
test('rejects invalid budget values',()=>{
  assert.equal(isCandidateWithinFreeTierPolicy(base,-1),false);
  assert.equal(isCandidateWithinFreeTierPolicy(base,Number.NaN),false);
});
