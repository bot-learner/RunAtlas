// Match the dashboard's single-run CSV and multi-run export formats.
const encoder = new TextEncoder();
function cell(text) {
  if (/^\s*[=+@-]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

export function csv(runs, detailed = true) {
  const rows = ["\ufeff" + (detailed ? "run_id,run_name," : "") + "metric,step,value"];
  for (const run of runs) {
    const prefix = detailed ? cell(run.id) + "," + cell(run.name) + "," : "";
    for (const [key, series] of Object.entries(run.series)) {
      const start = prefix + cell(key) + ",";
      for (const [step, value] of series) rows.push(start + step + "," + value);
    }
  }
  return rows.join("\r\n") + "\r\n";
}

// ZIP with stored entries, so the browser needs no CDN or compression library.
// There are at most six small, ASCII-named files per example project.
function crc32(bytes) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return ~crc;
}

export function zip(runs, report, combined = false) {
  const entries = [], directory = [];
  let offset = 0, size = 0;
  const files = combined ? [["metrics.csv",csv(runs)]] :
    runs.map((run,i)=>[String(i+1).padStart(3,"0")+"-"+run.id+".csv",csv([run])]);
  if (report) files.push(["report.html",report]);
  files.forEach(([path,text]) => {
    const name = encoder.encode(path), data = encoder.encode(text);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(12, 33, true); // 1980-01-01
    local.setUint32(14, crc32(data), true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, name.length, true);
    entries.push(local, name, data);
    const record = new DataView(new ArrayBuffer(46));
    record.setUint32(0, 0x02014b50, true);
    record.setUint16(4, 20, true);
    new Uint8Array(record.buffer).set(new Uint8Array(local.buffer, 4), 6);
    record.setUint32(42, offset, true);
    directory.push(record, name);
    size += record.byteLength + name.length;
    offset += local.byteLength + name.length + data.length;
  });
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  return new Blob([...entries, ...directory, end], {type:"application/zip"});
}
