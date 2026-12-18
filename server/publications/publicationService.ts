import JSZip from 'jszip';
import type {PgPool} from '../agents/postgresQueue.ts';
import {withTenant} from '../db/postgres/tenant.ts';

export interface PublicationInput {
  tenantId:string;title:string;slug:string;language?:string;
  format?:'digital-book'|'magazine'|'website-publication';
  content:Record<string,unknown>;
}
export async function createPublication(pool:PgPool,input:PublicationInput){
  const slug=input.slug.toLowerCase().trim();
  if(!/^[a-z0-9][a-z0-9-]{1,90}$/.test(slug))throw new Error('INVALID_PUBLICATION_SLUG');
  return withTenant(pool,{tenantId:input.tenantId},async client=>{
    const r=await client.query(
      `INSERT INTO publications(tenant_id,title,slug,language,format,content)
       VALUES($1,$2,$3,$4,$5,$6::jsonb) RETURNING id,title,slug,language,format,status,created_at`,
      [input.tenantId,input.title.trim().slice(0,240),slug,input.language||'ur',
       input.format||'digital-book',JSON.stringify(input.content)]
    );
    return r.rows[0];
  });
}
export async function getPublication(pool:PgPool,tenantId:string,id:string){
  return withTenant(pool,{tenantId},async client=>{
    const r=await client.query(
      'SELECT id,title,slug,language,format,content,status,created_at,updated_at FROM publications WHERE tenant_id=$1 AND id=$2',
      [tenantId,id]
    );
    return r.rows[0]||null;
  });
}
export async function exportPublicationZip(pool:PgPool,tenantId:string,id:string){
  const publication=await getPublication(pool,tenantId,id);
  if(!publication)throw new Error('PUBLICATION_NOT_FOUND');
  const content=publication.content as Record<string,unknown>;
  const chapters=Array.isArray(content.chapters)?content.chapters:[];
  const markdown=[
    `# ${publication.title}`,
    '',
    `Language: ${publication.language}`,
    '',
    ...chapters.flatMap((chapter:any,index:number)=>[
      `## ${String(chapter.title||`Chapter ${index+1}`)}`,
      '',
      String(chapter.body||''),
      ''
    ])
  ].join('\n');
  const zip=new JSZip();
  zip.file('book.md',markdown);
  zip.file('publication.json',JSON.stringify(publication,null,2));
  zip.file('README.txt','NEXORA AI digital publication export. Review rights, citations and formatting before publishing.\n');
  return {
    filename:`${publication.slug}.zip`,
    content:await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'})
  };
}

/** Seed metadata only; actual chapters must be authored and reviewed by the owner. */
export async function createKanoonchaKamroyTemplate(pool:PgPool,tenantId:string){
  return createPublication(pool,{
    tenantId,title:'قانونچہ کامروی',slug:'qanooncha-kamroy',language:'ur',
    format:'digital-book',
    content:{
      description:'اردو ڈیجیٹل کتاب کا مسودہ',
      chapters:[],
      editorialStatus:'draft',
      requiresHumanReview:true
    }
  });
}
