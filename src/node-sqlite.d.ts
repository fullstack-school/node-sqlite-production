// #region types
// @types/node 26.6.12 has DatabaseSync but not the Database name Node 26.11 added. Delete this
// file once it does.
import 'node:sqlite';

declare module 'node:sqlite' {
  class Database extends DatabaseSync {}
}
// #endregion
