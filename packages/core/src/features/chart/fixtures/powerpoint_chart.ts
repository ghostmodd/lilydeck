/**
 * Parts of a clustered column chart as PowerPoint 2016 saves it (decisions.md I66: no
 * binary files in the repository). The chart part references an embedded workbook,
 * a chart style and a color style; the values visible on the slide are the caches
 * (`c:strCache`, `c:numCache`). The import test makes the workbook and the chart's
 * relationships unreadable, to prove that they are never opened.
 */

const C = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

export const POWERPOINT_CATEGORIES = ["Category 1", "Category 2", "Category 3", "Category 4"];
export const POWERPOINT_SERIES = [
  { name: "Series 1", values: [4.3, 2.5, 3.5, 4.5] },
  { name: "Series 2", values: [2.4, 4.4, 1.8, 2.8] },
  { name: "Series 3", values: [2, 2, 3, 5] },
];

const textProps = (size: number) =>
  `<c:txPr><a:bodyPr rot="-60000000" spcFirstLastPara="1" vertOverflow="ellipsis" vert="horz" wrap="square" anchor="ctr" anchorCtr="1"/><a:lstStyle/>` +
  `<a:p><a:pPr><a:defRPr sz="${size}" b="0" i="0" u="none" strike="noStrike" kern="1200" baseline="0">` +
  `<a:solidFill><a:schemeClr val="tx1"><a:lumMod val="65000"/><a:lumOff val="35000"/></a:schemeClr></a:solidFill>` +
  `<a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>`;

function series(index: number): string {
  const s = POWERPOINT_SERIES[index]!;
  const column = String.fromCharCode(66 + index);
  const cats = POWERPOINT_CATEGORIES.map(
    (c, i) => `<c:pt idx="${i}"><c:v>${c}</c:v></c:pt>`,
  ).join("");
  const vals = s.values.map((v, i) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`).join("");
  return (
    `<c:ser><c:idx val="${index}"/><c:order val="${index}"/>` +
    `<c:tx><c:strRef><c:f>Sheet1!$${column}$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${s.name}</c:v></c:pt></c:strCache></c:strRef></c:tx>` +
    `<c:spPr><a:solidFill><a:schemeClr val="accent${index + 1}"/></a:solidFill><a:ln><a:noFill/></a:ln><a:effectLst/></c:spPr>` +
    `<c:invertIfNegative val="0"/>` +
    `<c:cat><c:strRef><c:f>Sheet1!$A$2:$A$5</c:f><c:strCache><c:ptCount val="4"/>${cats}</c:strCache></c:strRef></c:cat>` +
    `<c:val><c:numRef><c:f>Sheet1!$${column}$2:$${column}$5</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="4"/>${vals}</c:numCache></c:numRef></c:val>` +
    `<c:extLst><c:ext uri="{C3380CC4-5D6E-409C-BE32-E72D297353CC}" xmlns:c16="http://schemas.microsoft.com/office/drawing/2014/chart"><c16:uniqueId val="{0000000${index}-0D9B-4C8B-8B3A-6C1B3B5E9F0A}"/></c:ext></c:extLst>` +
    `</c:ser>`
  );
}

const axisLine =
  '<c:spPr><a:noFill/><a:ln w="9525" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="tx1"><a:lumMod val="15000"/><a:lumOff val="85000"/></a:schemeClr></a:solidFill><a:round/></a:ln><a:effectLst/></c:spPr>';

/** `ppt/charts/chart1.xml`. */
export const POWERPOINT_CHART_XML =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n` +
  `<c:chartSpace xmlns:c="${C}" xmlns:a="${A}" xmlns:r="${R}" xmlns:c16r2="http://schemas.microsoft.com/office/drawing/2015/06/chart">` +
  `<c:date1904 val="0"/><c:lang val="en-US"/><c:roundedCorners val="0"/>` +
  `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="c14" xmlns:c14="http://schemas.microsoft.com/office/drawing/2007/8/2/chart"><c14:style val="102"/></mc:Choice><mc:Fallback><c:style val="2"/></mc:Fallback></mc:AlternateContent>` +
  `<c:chart><c:autoTitleDeleted val="1"/><c:plotArea><c:layout/>` +
  `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>` +
  series(0) +
  series(1) +
  series(2) +
  `<c:dLbls><c:showLegendKey val="0"/><c:showVal val="0"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>` +
  `<c:gapWidth val="219"/><c:overlap val="-27"/><c:axId val="1745658768"/><c:axId val="1745661168"/></c:barChart>` +
  `<c:catAx><c:axId val="1745658768"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/>` +
  `<c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>${axisLine}${textProps(1197)}` +
  `<c:crossAx val="1745661168"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>` +
  `<c:valAx><c:axId val="1745661168"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/>` +
  `<c:majorGridlines>${axisLine}</c:majorGridlines><c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>` +
  `<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln><a:effectLst/></c:spPr>${textProps(1197)}` +
  `<c:crossAx val="1745658768"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>` +
  `<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln><a:effectLst/></c:spPr></c:plotArea>` +
  `<c:legend><c:legendPos val="b"/><c:overlay val="0"/><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln><a:effectLst/></c:spPr>${textProps(1197)}</c:legend>` +
  `<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>` +
  `<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln><a:effectLst/></c:spPr>` +
  `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr/></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>` +
  `<c:externalData r:id="rId3"><c:autoUpdate val="0"/></c:externalData></c:chartSpace>`;

/**
 * `ppt/charts/_rels/chart1.xml.rels`: workbook, style and colors. It carries a DOCTYPE, so
 * reading it would end the import with `import/xml-doctype`.
 */
export const POWERPOINT_CHART_RELS =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<!DOCTYPE r>` +
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/package" Target="../embeddings/Microsoft_Excel_Worksheet.xlsx"/>` +
  `<Relationship Id="rId2" Type="http://schemas.microsoft.com/office/2011/relationships/chartColorStyle" Target="colors1.xml"/>` +
  `<Relationship Id="rId1" Type="http://schemas.microsoft.com/office/2011/relationships/chartStyle" Target="style1.xml"/>` +
  `</Relationships>`;

/** The graphic frame of the slide, as PowerPoint writes it, referencing relationship `rId2`. */
export const POWERPOINT_FRAME =
  `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="Chart 3"/>` +
  `<p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>` +
  `<p:xfrm><a:off x="838200" y="1825625"/><a:ext cx="10515600" cy="4351338"/></p:xfrm>` +
  `<a:graphic><a:graphicData uri="${C}"><c:chart xmlns:c="${C}" xmlns:r="${R}" r:id="rId2"/></a:graphicData></a:graphic></p:graphicFrame>`;

/**
 * A combination chart as PowerPoint saves it (the deck that motivated decisions.md I116):
 * «План» and «Факт» as clustered columns; «Delta» and «Affinity» as lines on a secondary
 * value axis, the lines themselves invisible (no fill, no markers) so only their labels in
 * `0%` show; the secondary value axis is hidden.
 */
export const COMBO_SERIES = [
  { name: "План", values: [120, 135, 150] },
  { name: "Факт", values: [110, 140, 160] },
  { name: "Delta", values: [-0.0833, 0.037, 0.0667] },
  { name: "Affinity", values: [0.95, 1.17, 1.05] },
];
export const COMBO_CATEGORIES = ["Q1", "Q2", "Q3"];

function comboSeries(index: number, line: boolean): string {
  const s = COMBO_SERIES[index]!;
  const column = String.fromCharCode(66 + index);
  const cats = COMBO_CATEGORIES.map((c, i) => `<c:pt idx="${i}"><c:v>${c}</c:v></c:pt>`).join("");
  const vals = s.values.map((v, i) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`).join("");
  const format = line ? "0%" : "General";
  const look = line
    ? '<c:spPr><a:ln w="28575" cap="rnd"><a:noFill/><a:round/></a:ln><a:effectLst/></c:spPr><c:marker><c:symbol val="none"/></c:marker>' +
      '<c:dLbls><c:numFmt formatCode="0%" sourceLinked="0"/><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr><c:dLblPos val="t"/>' +
      '<c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>'
    : `<c:spPr><a:solidFill><a:schemeClr val="accent${index + 1}"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr><c:invertIfNegative val="0"/>`;
  return (
    `<c:ser><c:idx val="${index}"/><c:order val="${index}"/>` +
    `<c:tx><c:strRef><c:f>Sheet1!$${column}$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${s.name}</c:v></c:pt></c:strCache></c:strRef></c:tx>` +
    look +
    `<c:cat><c:strRef><c:f>Sheet1!$A$2:$A$4</c:f><c:strCache><c:ptCount val="3"/>${cats}</c:strCache></c:strRef></c:cat>` +
    `<c:val><c:numRef><c:f>Sheet1!$${column}$2:$${column}$4</c:f><c:numCache><c:formatCode>${format}</c:formatCode><c:ptCount val="3"/>${vals}</c:numCache></c:numRef></c:val>` +
    (line ? '<c:smooth val="0"/>' : "") +
    `</c:ser>`
  );
}

const labelsOff =
  '<c:dLbls><c:showLegendKey val="0"/><c:showVal val="0"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>';

/** `ppt/charts/chart1.xml` of the combination chart. */
export const POWERPOINT_COMBO_XML =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n` +
  `<c:chartSpace xmlns:c="${C}" xmlns:a="${A}" xmlns:r="${R}">` +
  `<c:date1904 val="0"/><c:lang val="ru-RU"/><c:roundedCorners val="0"/>` +
  `<c:chart><c:autoTitleDeleted val="1"/><c:plotArea><c:layout/>` +
  `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>` +
  comboSeries(0, false) +
  comboSeries(1, false) +
  `${labelsOff}<c:gapWidth val="219"/><c:overlap val="-27"/><c:axId val="10"/><c:axId val="20"/></c:barChart>` +
  `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>` +
  comboSeries(2, true) +
  comboSeries(3, true) +
  `${labelsOff}<c:marker val="1"/><c:smooth val="0"/><c:axId val="30"/><c:axId val="40"/></c:lineChart>` +
  `<c:catAx><c:axId val="10"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/>` +
  `<c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>${axisLine}${textProps(1197)}` +
  `<c:crossAx val="20"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>` +
  `<c:valAx><c:axId val="20"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/>` +
  `<c:majorGridlines>${axisLine}</c:majorGridlines><c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>` +
  `${textProps(1197)}<c:crossAx val="10"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>` +
  `<c:valAx><c:axId val="40"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="1"/><c:axPos val="r"/>` +
  `<c:numFmt formatCode="0%" sourceLinked="1"/><c:majorTickMark val="out"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>` +
  `<c:crossAx val="30"/><c:crosses val="max"/><c:crossBetween val="between"/></c:valAx>` +
  `<c:catAx><c:axId val="30"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="1"/><c:axPos val="b"/>` +
  `<c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="out"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>` +
  `<c:crossAx val="40"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>` +
  `</c:plotArea>` +
  `<c:legend><c:legendPos val="b"/><c:overlay val="0"/>${textProps(1197)}</c:legend>` +
  `<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>` +
  `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr/></a:pPr><a:endParaRPr lang="ru-RU"/></a:p></c:txPr>` +
  `<c:externalData r:id="rId3"><c:autoUpdate val="0"/></c:externalData></c:chartSpace>`;
