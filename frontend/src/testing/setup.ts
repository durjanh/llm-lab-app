import { configure } from '@testing-library/react';

/* Testing Library gives up waiting for an element after one second by default. Alone each page test settles in a
   fraction of that, but the whole suite under coverage's instrumentation is several times slower, and tests that
   pass alone time out there (the MCP, Delivery and agent frameworks pages each did). Five seconds is still quick to
   fail a test that is really broken. */
configure({ asyncUtilTimeout: 5000 });
