// Development only. All readable sources are included beside their minified output.
import {readFile, writeFile, rename} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {minify as minifyCSS} from 'csso';
import {minify as minifyJS} from 'terser';

const folder=path.join(path.dirname(fileURLToPath(import.meta.url)), 'assets');
for (const name of ['forms.js', 'admin.js', 'block.js', 'forms.css', 'forms-base.css', 'admin.css']) {
  const input=await readFile(path.join(folder,name),'utf8');
  const output=name.endsWith('.js')
    ? (await minifyJS(input,{compress:true,mangle:true,format:{comments:false}})).code
    : minifyCSS(input).css;
  const target=path.join(folder,name.replace(/\.(js|css)$/,'.min.$1'));
  const temporary=target+'.'+process.pid+'.tmp';
  await writeFile(temporary,output+'\n',{mode:0o644});
  await rename(temporary,target);
}
