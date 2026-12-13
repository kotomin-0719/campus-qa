const express = require('express');
const bcrypt = require('bcrypt');
const prisma = require('../lib/prisma');

const router = express.Router();

// ユーザー登録画面
router.get('/register', (req, res) => {
  res.render('register', { error: null });
});

// ユーザー登録処理
router.post('/register', async (req, res) => {
  const { name, email, password } = req.body;

  if (!name?.trim() || !email?.trim() || !password) {
    return res.render('register', {
      error: 'すべての項目を入力してください。'
    });
  }

  if (password.length < 8 || Buffer.byteLength(password) > 72) {
    return res.render('register', {
      error: 'パスワードは8文字以上、72バイト以内にしてください。'
    });
  }

  try {
    const hashedPassword = await bcrypt.hash(password, 10);

    await prisma.user.create({
      data: {
        name: name.trim(),
        email: email.trim().toLowerCase(),
        password: hashedPassword
      }
    });

    res.redirect('/auth/login');

  } catch (error) {
    res.render('register', {
      error: error.code === 'P2002'
        ? 'このメールアドレスは登録済みです。'
        : '登録に失敗しました。'
    });
  }
});

// ログイン画面
router.get('/login', (req, res) => {
  res.render('login', { error: null });
});

// ログイン処理
router.post('/login', async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.render('login', {
      error: 'すべての項目を入力してください。'
    });
  }

  try {
    const user = await prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() }
    });

    if (!user || !(await bcrypt.compare(password, user.password))) {
      return res.render('login', {
        error: 'メールアドレスまたはパスワードが違います。'
      });
    }

    req.session.regenerate((error) => {
      if (error) {
        return res.status(500).send('ログインに失敗しました。');
      }

      req.session.user = {
        id: user.id,
        name: user.name,
        email: user.email
      };

      req.session.save(() => res.redirect('/'));
    });

  } catch (error) {
    res.render('login', {
      error: 'ログインに失敗しました。'
    });
  }
});

// ログアウト処理
router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('connect.sid');
    res.redirect('/auth/login');
  });
});

module.exports = router;