require('dotenv').config();

const express = require('express');
const path = require('path');
const session = require('express-session');
const pg = require('pg');
const PgSession = require('connect-pg-simple')(session);

const indexRouter = require('./routes/index');
const authRouter = require('./routes/auth');

const app = express();

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL
});

const isProduction = process.env.NODE_ENV === 'production';

if (!process.env.SESSION_SECRET) {
  throw new Error('SESSION_SECRETが設定されていません。');
}

if (isProduction) {
  app.set('trust proxy', 1);
}

app.set('views', path.join(__dirname, 'views'));
app.set('view engine', 'ejs');

app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use(express.static(path.join(__dirname, 'public')));

app.use(session({
  store: new PgSession({
    pool,
    createTableIfMissing: true
  }),
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProduction,
    maxAge: 24 * 60 * 60 * 1000
  }
}));

app.use((req, res, next) => {
  res.locals.user = req.session.user || null;
  res.locals.unreadCount = 0;

  if (
    req.method === 'POST' &&
    req.get('sec-fetch-site') === 'cross-site'
  ) {
    return res.status(403).send('許可されていないリクエストです。');
  }

  next();
});

app.use('/auth', authRouter);
app.use('/', indexRouter);

app.use((req, res) => {
  res.status(404).send('ページが見つかりません。');
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).send('サーバーエラーが発生しました。');
});

module.exports = app;