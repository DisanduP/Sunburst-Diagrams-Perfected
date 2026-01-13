#!/usr/bin/env node
const fs = require('fs');
const csv = require('csv-parser');
const { create } = require('xmlbuilder2');
const yargs = require('yargs/yargs');
const { hideBin } = require('yargs/helpers');

const argv = yargs(hideBin(process.argv))
  .option('input', { alias: 'i', type: 'string', description: 'Input CSV path', demandOption: true })
  .option('output', { alias: 'o', type: 'string', description: 'Output Drawio path', default: 'sunburst_colors.drawio' })
  .argv;

// --- CONFIGURATION ---
const CENTER_X = 2000;
const CENTER_Y = 2000;
const RING_WIDTH = 180;
const CENTER_RADIUS = 150;

// Expanded Palette (Material Design 500s) for better variety
const PALETTE = [
  '#F44336', // Red
  '#9C27B0', // Purple
  '#3F51B5', // Indigo
  '#2196F3', // Blue
  '#009688', // Teal
  '#4CAF50', // Green
  '#FFEB3B', // Yellow
  '#FF9800', // Orange
  '#795548', // Brown
  '#607D8B', // Blue Grey
  '#E91E63', // Pink
  '#673AB7'  // Deep Purple
];

// --- 1. DATA PARSING ---
const buildTree = (data) => {
  // Level 0 is the invisible container
  const root = { id: 'root', label: 'Total', value: 0, children: {}, level: 0 };

  data.forEach(row => {
    const pathStr = row.Path || row.path || Object.values(row)[0];
    let valStr = row.Value || row.value || Object.values(row)[1];
    if (typeof valStr === 'string') valStr = valStr.replace(/[^0-9.]/g, '');
    const val = parseFloat(valStr) || 1;

    if (!pathStr) return;

    const parts = pathStr.split('/').map(s => s.trim()).filter(s => s);
    let currentLevel = root;

    parts.forEach((part, index) => {
      if (!currentLevel.children[part]) {
        currentLevel.children[part] = {
          id: `node_${Math.random().toString(36).substr(2, 9)}`,
          label: part,
          value: 0,
          children: {},
          level: index + 1
        };
      }
      currentLevel = currentLevel.children[part];
    });
    currentLevel.value += val;
  });
  return root;
};

const aggregateValues = (node) => {
  const children = Object.values(node.children);
  if (children.length > 0) {
    let sum = 0;
    children.forEach(child => sum += aggregateValues(child));
    node.value = sum; 
  }
  return node.value;
};

const flattenTree = (node, list = []) => {
  list.push(node);
  Object.values(node.children).forEach(child => flattenTree(child, list));
  return list;
};

// --- 2. COLOR LOGIC ---
// Finds the level where branching actually starts to assign colors there
const getColorKey = (node, allNodes) => {
    // Walk up the tree. We want the ancestor that is a direct child of the "Color Root"
    // The "Color Root" is the shallowest node that has multiple children.
    
    // 1. Trace lineage up to Root
    let lineage = [];
    let curr = node;
    while(curr.level > 0) {
        lineage.unshift(curr); // Add to front
        const parent = allNodes.find(n => Object.values(n.children).includes(curr));
        if(!parent) break;
        curr = parent;
    }

    // 2. Find the "Branch Point" (First node in lineage with siblings)
    // Actually simpler: Just pick the node at Level 2 (Category) if Level 1 is unique.
    // If the data is Root -> Music -> Rock, we want the color determined by Rock (index 1).
    // If the data is Root -> North/South/East/West, we want color determined by Region (index 0).
    
    // Heuristic: Use the node at depth 1. If depth 1 has only 1 node total, use depth 2.
    const level1Nodes = allNodes.filter(n => n.level === 1);
    const meaningfulLevel = (level1Nodes.length === 1) ? 2 : 1;
    
    if (lineage.length >= meaningfulLevel) {
        // Return the label of the ancestor at the meaningful level
        return lineage[meaningfulLevel - 1].label;
    }
    return node.label; // Fallback
};

// --- 3. XML GENERATION ---
const generateDrawioXml = (rootNode) => {
  const assignAngles = (node, start, end) => {
    node.startAngle = start;
    node.endAngle = end;
    let current = start;
    const total = end - start;
    Object.values(node.children).forEach(child => {
      const share = child.value / node.value;
      const childEnd = current + (total * share);
      assignAngles(child, current, childEnd);
      current = childEnd;
    });
  };
  
  assignAngles(rootNode, 0, 1);
  let allNodes = flattenTree(rootNode);
  allNodes.sort((a, b) => b.level - a.level); // Painter's Algo

  const doc = create({ version: '1.0', encoding: 'UTF-8' })
    .ele('mxfile', { host: 'Electron', agent: 'SunburstCLI' })
    .ele('diagram', { id: 'diagram_1', name: 'Sunburst Final' })
    .ele('mxGraphModel', { dx: '4000', dy: '4000', grid: '1', gridSize: '10', guides: '1', tooltips: '1', connect: '1', arrows: '1', fold: '1', page: '1', pageScale: '1', pageWidth: '4000', pageHeight: '4000', math: '0', shadow: '0' })
    .ele('root');

  doc.ele('mxCell', { id: '0' });
  doc.ele('mxCell', { id: '1', parent: '0' });

  // Draw Wedges
  allNodes.forEach((node) => {
    if (node.level === 0) return;

    const outerRadius = CENTER_RADIUS + (node.level * RING_WIDTH);
    const size = outerRadius * 2;
    
    // -- SMART COLORING --
    const key = getColorKey(node, allNodes);
    // Hash string to int
    const hash = key.split('').reduce((a,b)=>a+b.charCodeAt(0),0);
    const fillColor = PALETTE[hash % PALETTE.length];

    doc.ele('mxCell', {
      id: node.id,
      value: '', 
      style: `shape=mxgraph.basic.pie;startAngle=${node.startAngle};endAngle=${node.endAngle};fillColor=${fillColor};strokeColor=#FFFFFF;strokeWidth=2;rotation=-90;`,
      parent: '1',
      vertex: '1'
    }).ele('mxGeometry', { 
      x: CENTER_X - outerRadius, 
      y: CENTER_Y - outerRadius, 
      width: size, 
      height: size, 
      as: 'geometry' 
    }).up();
  });

  // Draw Center
  doc.ele('mxCell', {
    id: 'center_circle',
    value: `${rootNode.label}\n${rootNode.value}`,
    style: `ellipse;whiteSpace=wrap;html=1;aspect=fixed;fillColor=#FFFFFF;strokeColor=#666666;fontStyle=1;fontSize=16;fontColor=#333333;`,
    parent: '1',
    vertex: '1'
  }).ele('mxGeometry', { 
    x: CENTER_X - CENTER_RADIUS, 
    y: CENTER_Y - CENTER_RADIUS, 
    width: CENTER_RADIUS * 2, 
    height: CENTER_RADIUS * 2, 
    as: 'geometry' 
  }).up();

  // Draw Labels
  allNodes.forEach((node) => {
    if (node.level === 0) return;

    const innerR = CENTER_RADIUS + (node.level - 1) * RING_WIDTH;
    const outerR = CENTER_RADIUS + node.level * RING_WIDTH;
    const midR = (innerR + outerR) / 2;

    const midVal = node.startAngle + (node.endAngle - node.startAngle) / 2;
    const theta = (midVal * 2 * Math.PI) - (Math.PI / 2);

    const txtX = CENTER_X + midR * Math.cos(theta);
    const txtY = CENTER_Y + midR * Math.sin(theta);

    doc.ele('mxCell', {
        id: `lbl_${node.id}`,
        value: `${node.label}\n(${node.value})`,
        style: `text;html=1;strokeColor=none;fillColor=none;align=center;verticalAlign=middle;whiteSpace=wrap;rounded=0;fontColor=#000000;fontSize=11;fontStyle=1;`,
        parent: '1',
        vertex: '1'
    }).ele('mxGeometry', { 
        x: txtX - 50, 
        y: txtY - 15, 
        width: 100, 
        height: 30, 
        as: 'geometry' 
    }).up();
  });

  return doc.end({ prettyPrint: true });
};

// --- MAIN ---
const results = [];
fs.createReadStream(argv.input)
  .pipe(csv())
  .on('data', (data) => results.push(data))
  .on('end', () => {
    const tree = buildTree(results);
    aggregateValues(tree);
    const xml = generateDrawioXml(tree);
    fs.writeFileSync(argv.output, xml);
    console.log(`\nSuccess! Created ${argv.output} with Smart Coloring.`);
  });