const fs = require('fs');
const path = require('path');

const html2pdfDistPath = path.resolve(
  __dirname,
  '..',
  'node_modules',
  'html2pdf.js',
  'dist'
);
const html2pdfMapPath = path.join(html2pdfDistPath, 'SVGPathData.module.js.map');

const svgPathDataEntry = require.resolve('svg-pathdata');
const svgPathDataRoot = path.dirname(path.dirname(svgPathDataEntry));
const svgPathDataMapPath = path.join(svgPathDataRoot, 'lib', 'SVGPathData.module.js.map');

if (!fs.existsSync(svgPathDataMapPath)) {
  throw new Error(`Missing svg-pathdata source map: ${svgPathDataMapPath}`);
}

const sourceMap = JSON.parse(fs.readFileSync(svgPathDataMapPath, 'utf8'));
if (
  sourceMap.file !== 'SVGPathData.module.js' ||
  !Array.isArray(sourceMap.sources) ||
  !Array.isArray(sourceMap.sourcesContent) ||
  sourceMap.sources.length !== sourceMap.sourcesContent.length
) {
  throw new Error(`Unexpected svg-pathdata source map format: ${svgPathDataMapPath}`);
}

sourceMap.sources = sourceMap.sources.map(source => {
  const fileName = path.basename(source);
  if (source.startsWith('../src/')) {
    return `../../svg-pathdata/src/${fileName}`;
  }
  if (source.endsWith('/tslib/tslib.es6.js')) {
    return '../../tslib/tslib.es6.js';
  }
  throw new Error(`Unexpected svg-pathdata source map entry: ${source}`);
});

for (const source of sourceMap.sources) {
  const sourcePath = path.resolve(html2pdfDistPath, source);
  if (!fs.existsSync(sourcePath)) {
    throw new Error(`Missing source-map target: ${sourcePath}`);
  }
}

fs.writeFileSync(html2pdfMapPath, JSON.stringify(sourceMap));
