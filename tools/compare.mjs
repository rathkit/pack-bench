// Which results can be compared, shared by the report's tables and the charts so they cannot disagree.
export const labels = { rathkit: 'Rathkit Pack', bun: 'Bun', esbuild: 'esbuild', rolldown: 'rolldown', rspack: 'rspack', vite: 'Vite', webpack: 'webpack', rollup: 'Rollup', parcel2: 'Parcel 2', parcel3: 'Parcel 3' };
/** An output that does not do what the others do. */
export const broken = (runs) => runs === 'fails' || runs === 'DIFFERENT';
/** A library's served code is not run: its server figures are marked when that tool's build of it failed. */
export const libraryRuns = (res, name, tool) => (name === 'lodash' ? res.rows.find((r) => r.name === name && r.tool === tool && broken(r.runs))?.runs : undefined);
