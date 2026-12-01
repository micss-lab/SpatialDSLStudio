import path from 'path';

// The backend engines import the API middleware, whose config module exits
// when DATABASE_URL is unset. The benchmarks never open a database
// connection, so a placeholder is enough. Import this module first.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://benchmarks:unused@localhost:5432/unused';
process.env.NODE_ENV = process.env.NODE_ENV || 'benchmark';
process.env.MODEL_LIBRARY_DIR = process.env.MODEL_LIBRARY_DIR || path.resolve(__dirname, '../../examples/omniverse-assets');

export {};
