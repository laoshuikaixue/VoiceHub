
    import { resolveBoardEventsQuery } from './server/services/systemBoardService';
    const q = resolveBoardEventsQuery({ limit: '123.7' });
    console.log(q.limit);
  