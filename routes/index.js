const express = require('express');
const prisma = require('../lib/prisma');
const router = express.Router();

const categories = ['授業', '課外活動', 'その他'];

// ログイン確認
function requireLogin(req, res, next) {
  if (!req.session.user) {
    return res.redirect('/auth/login');
  }
  next();
}

// 非同期処理のエラー対策
function wrap(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

// IDのチェック
function validId(id) {
  return Number.isSafeInteger(id)
    && id > 0
    && id <= 2147483647;
}

// 未読通知の件数
router.use(wrap(async (req, res, next) => {
  res.locals.unreadCount = 0;

  if (req.session.user) {
    res.locals.unreadCount = await prisma.notification.count({
      where: {
        userId: req.session.user.id,
        isRead: false
      }
    });
  }

  next();
}));

// 質問一覧・検索
router.get('/', wrap(async (req, res) => {
  const keyword = String(req.query.keyword || '').trim();
  const category = String(req.query.category || '');
  const status = String(req.query.status || '');
  const sort = String(req.query.sort || 'new');

  const where = {};

  if (keyword) {
    where.OR = [
      { title: { contains: keyword, mode: 'insensitive' } },
      { content: { contains: keyword, mode: 'insensitive' } }
    ];
  }

  if (categories.includes(category)) {
    where.category = category;
  }

  if (status === 'resolved') {
    where.resolved = true;
  }

  if (status === 'unresolved') {
    where.resolved = false;
  }

  const questions = await prisma.question.findMany({
    where,
    include: {
      user: true,
      _count: {
        select: { answers: true }
      }
    },
    orderBy: sort === 'popular'
      ? [
          { answers: { _count: 'desc' } },
          { createdAt: 'desc' }
        ]
      : { createdAt: 'desc' }
  });

  res.render('index', {
    questions,
    keyword,
    category,
    status,
    sort,
    categories
  });
}));

// 自分の投稿
router.get('/mypage', requireLogin, wrap(async (req, res) => {
  const userId = req.session.user.id;

  const questions = await prisma.question.findMany({
    where: { userId },
    include: {
      _count: {
        select: { answers: true }
      }
    },
    orderBy: { createdAt: 'desc' }
  });

  const answers = await prisma.answer.findMany({
    where: { userId },
    include: {
      question: true,
      _count: {
        select: { likes: true }
      }
    },
    orderBy: { createdAt: 'desc' }
  });

  res.render('mypage', { questions, answers });
}));

// 質問投稿画面
router.get('/questions/new', requireLogin, (req, res) => {
  res.render('question-form', {
    question: null,
    categories,
    error: null
  });
});

// 質問の登録（Create）
router.post('/questions/new', requireLogin, wrap(async (req, res) => {
  const { title, content, category } = req.body;

  if (
    typeof title !== 'string' || !title.trim() ||
    typeof content !== 'string' || !content.trim() ||
    !categories.includes(category)
  ) {
    return res.status(400).render('question-form', {
      question: null,
      categories,
      error: 'すべての項目を正しく入力してください。'
    });
  }

  const question = await prisma.question.create({
    data: {
      title: title.trim(),
      content: content.trim(),
      category,
      userId: req.session.user.id
    }
  });

  res.redirect('/questions/' + question.id);
}));

// 質問の詳細表示
router.get('/questions/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);

  if (!validId(id)) {
    return res.status(404).send('質問が見つかりません。');
  }

  const question = await prisma.question.findUnique({
    where: { id },
    include: {
      user: true,
      answers: {
        include: {
          user: true,
          likes: true
        },
        orderBy: [
          { isBest: 'desc' },
          { createdAt: 'asc' }
        ]
      }
    }
  });

  if (!question) {
    return res.status(404).send('質問が見つかりません。');
  }

  res.render('question-detail', { question });
}));

// 質問の投稿者本人か確認
const requireOwner = wrap(async (req, res, next) => {
  const id = Number(req.params.id);

  if (!validId(id)) {
    return res.status(404).send('質問が見つかりません。');
  }

  const question = await prisma.question.findUnique({
    where: { id }
  });

  if (!question) {
    return res.status(404).send('質問が見つかりません。');
  }

  if (question.userId !== req.session.user.id) {
    return res.status(403).send('操作する権限がありません。');
  }

  req.question = question;
  next();
});

// 質問編集画面
router.get(
  '/questions/:id/edit',
  requireLogin,
  requireOwner,
  (req, res) => {
    res.render('question-form', {
      question: req.question,
      categories,
      error: null
    });
  }
);

// 質問の更新（Update）
router.post(
  '/questions/:id/edit',
  requireLogin,
  requireOwner,
  wrap(async (req, res) => {
    const { title, content, category } = req.body;

    if (
      typeof title !== 'string' || !title.trim() ||
      typeof content !== 'string' || !content.trim() ||
      !categories.includes(category)
    ) {
      return res.status(400).render('question-form', {
        question: req.question,
        categories,
        error: 'すべての項目を正しく入力してください。'
      });
    }

    await prisma.question.update({
      where: { id: req.question.id },
      data: {
        title: title.trim(),
        content: content.trim(),
        category
      }
    });

    res.redirect('/questions/' + req.question.id);
  })
);

// 質問の削除（Delete）
router.post(
  '/questions/:id/delete',
  requireLogin,
  requireOwner,
  wrap(async (req, res) => {
    await prisma.question.delete({
      where: { id: req.question.id }
    });

    res.redirect('/');
  })
);

// 解決状態の変更
router.post(
  '/questions/:id/status',
  requireLogin,
  requireOwner,
  wrap(async (req, res) => {
    await prisma.question.update({
      where: { id: req.question.id },
      data: {
        resolved: !req.question.resolved
      }
    });

    res.redirect('/questions/' + req.question.id);
  })
);

// 回答の投稿・通知の作成
router.post(
  '/questions/:id/answers',
  requireLogin,
  wrap(async (req, res) => {
    const id = Number(req.params.id);
    const { content } = req.body;
    const userId = req.session.user.id;

    if (!validId(id)) {
      return res.status(404).send('質問が見つかりません。');
    }

    if (typeof content !== 'string' || !content.trim()) {
      return res.status(400).send('回答内容を入力してください。');
    }

    const question = await prisma.question.findUnique({
      where: { id }
    });

    if (!question) {
      return res.status(404).send('質問が見つかりません。');
    }

    await prisma.$transaction(async (tx) => {
      const answer = await tx.answer.create({
        data: {
          content: content.trim(),
          questionId: id,
          userId
        }
      });

      if (question.userId !== userId) {
        await tx.notification.create({
          data: {
            message:
              '「' + question.title + '」に新しい回答が届きました。',
            userId: question.userId,
            questionId: id,
            answerId: answer.id
          }
        });
      }
    });

    res.redirect('/questions/' + id);
  })
);

// 回答の削除
router.post(
  '/answers/:id/delete',
  requireLogin,
  wrap(async (req, res) => {
    const id = Number(req.params.id);

    if (!validId(id)) {
      return res.status(404).send('回答が見つかりません。');
    }

    const answer = await prisma.answer.findUnique({
      where: { id }
    });

    if (!answer) {
      return res.status(404).send('回答が見つかりません。');
    }

    if (answer.userId !== req.session.user.id) {
      return res.status(403).send('削除する権限がありません。');
    }

    await prisma.answer.delete({
      where: { id }
    });

    res.redirect('/questions/' + answer.questionId);
  })
);

// ベストアンサーの選択
router.post(
  '/questions/:id/best/:answerId',
  requireLogin,
  requireOwner,
  wrap(async (req, res) => {
    const answerId = Number(req.params.answerId);
    const questionId = req.question.id;

    if (!validId(answerId)) {
      return res.status(404).send('回答が見つかりません。');
    }

    const answer = await prisma.answer.findFirst({
      where: {
        id: answerId,
        questionId
      }
    });

    if (!answer) {
      return res.status(404).send('回答が見つかりません。');
    }

    await prisma.$transaction(async (tx) => {
      // 同じ質問に対する選択処理を直列化
      await tx.question.update({
        where: { id: questionId },
        data: { updatedAt: new Date() }
      });

      await tx.answer.updateMany({
        where: { questionId },
        data: { isBest: false }
      });

      await tx.answer.update({
        where: { id: answerId },
        data: { isBest: true }
      });
    });

    res.redirect('/questions/' + questionId);
  })
);

// いいねの追加・取り消し
router.post(
  '/answers/:id/like',
  requireLogin,
  wrap(async (req, res) => {
    const answerId = Number(req.params.id);
    const userId = req.session.user.id;

    if (!validId(answerId)) {
      return res.status(404).send('回答が見つかりません。');
    }

    const answer = await prisma.answer.findUnique({
      where: { id: answerId }
    });

    if (!answer) {
      return res.status(404).send('回答が見つかりません。');
    }

    if (req.body.action === 'remove') {
      await prisma.like.deleteMany({
        where: {
          userId,
          answerId
        }
      });
    } else {
      await prisma.like.upsert({
        where: {
          userId_answerId: {
            userId,
            answerId
          }
        },
        update: {},
        create: {
          userId,
          answerId
        }
      });
    }

    res.redirect('/questions/' + answer.questionId);
  })
);

// 通知一覧
router.get(
  '/notifications',
  requireLogin,
  wrap(async (req, res) => {
    const notifications = await prisma.notification.findMany({
      where: {
        userId: req.session.user.id
      },
      orderBy: { createdAt: 'desc' }
    });

    res.render('notifications', { notifications });
  })
);

// 通知を既読にして質問へ移動
router.post(
  '/notifications/:id/read',
  requireLogin,
  wrap(async (req, res) => {
    const id = Number(req.params.id);

    if (!validId(id)) {
      return res.status(404).send('通知が見つかりません。');
    }

    const notification = await prisma.notification.findFirst({
      where: {
        id,
        userId: req.session.user.id
      }
    });

    if (!notification) {
      return res.status(404).send('通知が見つかりません。');
    }

    await prisma.notification.update({
      where: { id },
      data: { isRead: true }
    });

    res.redirect('/questions/' + notification.questionId);
  })
);

// すべての通知を既読にする
router.post(
  '/notifications/read-all',
  requireLogin,
  wrap(async (req, res) => {
    await prisma.notification.updateMany({
      where: {
        userId: req.session.user.id,
        isRead: false
      },
      data: { isRead: true }
    });

    res.redirect('/notifications');
  })
);

module.exports = router;