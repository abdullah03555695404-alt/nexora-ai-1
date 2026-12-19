import assert from 'node:assert/strict';
import {test} from 'node:test';
import {stripOuterTransaction} from '../db/postgres/migrate.ts';

test('migration wrapper stripping handles leading SQL comments and BOM',()=>{
 const sql='-- migration note\n/* extra note */\nBEGIN;\nSELECT 1;\nCOMMIT;\n';
 assert.equal(stripOuterTransaction(sql).trim(),'SELECT 1;');
 const bom='\uFEFFBEGIN;\nSELECT 2;\nCOMMIT;';
 assert.equal(stripOuterTransaction(bom).trim(),'SELECT 2;');
});
