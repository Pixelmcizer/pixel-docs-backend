import 'reflect-metadata';
import express, { Request, Response } from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import dotenv from 'dotenv';
import { AppDataSource } from './data-source';
import { errorLogger, requestLogger } from './middleware/logger.middleware';
import authRoutes from './routes/auth.routes';
import documentRoutes from './routes/document.routes';
import { logger } from './utils/logger';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;
const CLIENT_URL = process.env.CLIENT_URL || 'http://localhost:5173';

app.use(
  cors({
    origin: CLIENT_URL,
    credentials: true,
  }),
);
app.use(express.json());
app.use(cookieParser());
app.use(requestLogger);

app.use('/api/auth', authRoutes);
app.use('/api/docs', documentRoutes);

// Health check and Supabase DB test route
app.get('/api/health', async (req: Request, res: Response) => {
  try {
    await AppDataSource.query('SELECT 1');
    res.json({
      status: 'ok',
      message: 'Server is running and connected to Supabase PostgreSQL!',
    });
  } catch (error) {
    res.locals.errorLogged = true;
    logger.error('Health check DB query failed', error, {
      method: req.method,
      path: req.originalUrl,
    });
    res.status(500).json({
      status: 'error',
      message: 'Failed to query database',
      error: (error as Error).message,
    });
  }
});

// Example route
app.get('/api', (req: Request, res: Response) => {
  res.json({ message: 'Welcome to pixel_docs API' });
});

app.use(errorLogger);

process.on('unhandledRejection', (reason) => {
  logger.errorSync('Unhandled Promise Rejection', reason);
});

process.on('uncaughtException', (err) => {
  logger.errorSync('Uncaught Exception', err);
  process.exit(1);
});

async function bootstrap() {
  try {
    await AppDataSource.initialize();
    logger.info('TypeORM DataSource initialized');

    const server = app.listen(PORT, () => {
      logger.info(`Express server running on http://localhost:${PORT}`);
    });

    server.on('error', (err) => {
      logger.errorSync('HTTP server failed to start', err, { port: PORT });
      process.exit(1);
    });
  } catch (error) {
    logger.errorSync('Failed to initialize TypeORM DataSource', error);
    process.exit(1);
  }
}

void bootstrap();
