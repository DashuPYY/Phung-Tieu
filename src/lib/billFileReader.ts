import { readSheet } from 'read-excel-file/browser';
import {
  decodeBillBytes,
  ImportedBillRow,
  parseBillMatrix,
  ParsedBillFileSummary,
  parseCsvMatrix,
} from '../shared/billImportLogic';

const MAX_BILL_FILE_BYTES = 15 * 1024 * 1024; // 15 MB

export async function parseUploadedBillFile(file: File): Promise<{
  rows: ImportedBillRow[];
  summary: ParsedBillFileSummary;
}> {
  const lowerName = file.name.toLowerCase();
  if (file.size === 0) {
    return {
      rows: [],
      summary: {
        fileName: file.name,
        platform: 'unknown',
        encoding: '-',
        totalRows: 0,
        readyCount: 0,
        duplicateCount: 0,
        filteredCount: 0,
        error: '文件内容为空，请确认已选择正确的账单导出文件。',
      },
    };
  }
  if (file.size > MAX_BILL_FILE_BYTES) {
    return {
      rows: [],
      summary: {
        fileName: file.name,
        platform: 'unknown',
        encoding: '-',
        totalRows: 0,
        readyCount: 0,
        duplicateCount: 0,
        filteredCount: 0,
        error: '单个账单文件不能超过 15 MB，建议按季度或按月分批导入。',
      },
    };
  }

  try {
    if (lowerName.endsWith('.xlsx')) {
      const matrix = await readSheet(file);
      return parseBillMatrix(matrix, file.name, 'XLSX');
    }

    if (lowerName.endsWith('.csv') || lowerName.endsWith('.txt')) {
      const buffer = await file.arrayBuffer();
      const { text, encoding } = decodeBillBytes(new Uint8Array(buffer));
      const matrix = parseCsvMatrix(text);
      return parseBillMatrix(matrix, file.name, encoding);
    }

    return {
      rows: [],
      summary: {
        fileName: file.name,
        platform: 'unknown',
        encoding: '-',
        totalRows: 0,
        readyCount: 0,
        duplicateCount: 0,
        filteredCount: 0,
        error: '不支持的文件格式，请上传微信支付或支付宝官方导出的 .csv 或 .xlsx 文件。',
      },
    };
  } catch (err) {
    return {
      rows: [],
      summary: {
        fileName: file.name,
        platform: 'unknown',
        encoding: '-',
        totalRows: 0,
        readyCount: 0,
        duplicateCount: 0,
        filteredCount: 0,
        error: err instanceof Error ? `文件解析失败：${err.message}` : '文件解析失败，请检查文件是否加密或损坏。',
      },
    };
  }
}
