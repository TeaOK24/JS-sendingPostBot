require('dotenv').config();
const { Telegraf, Markup, Scenes, session } = require('telegraf');

const bot = new Telegraf(process.env.BOT_TOKEN);
const CHANNEL_ID = process.env.CHANNEL_ID;
const REQUIRED_CHANNEL = process.env.REQUIRED_CHANNEL;

// Сцена создания поста
const createPostScene = new Scenes.BaseScene('createPost');

createPostScene.enter(async (ctx) => {
    ctx.scene.state.post = { text: null, media: null, mediaType: null };
    await ctx.reply(
        'Отправьте текст поста, который будет опубликован в канале.\n\n' +
        'Вы можете добавить одно изображение или видео после текста.',
        Markup.keyboard([['Отменить']]).resize()
    );
});

createPostScene.on('text', async (ctx) => {
    if (ctx.message.text === 'Отменить') {
        await ctx.reply('Создание поста отменено', Markup.removeKeyboard());
        return ctx.scene.leave();
    }

    ctx.scene.state.post.text = ctx.message.text;
    await ctx.reply(
        'Текст сохранён. Теперь вы можете отправить одно изображение или видео для поста ' +
        '(не более 10MB), либо нажмите кнопку чтобы пропустить.',
        Markup.inlineKeyboard([
            Markup.button.callback('Пропустить добавление медиа', 'skip_media'),
        ])
    );
});

createPostScene.action('skip_media', async (ctx) => {
    await ctx.answerCbQuery();
    await showPostPreview(ctx, ctx.scene.state.post);
    return ctx.scene.enter('confirmPost', { post: ctx.scene.state.post });
});

createPostScene.on(['photo', 'video'], async (ctx) => {
    const post = ctx.scene.state.post;
    post.text = ctx.message.caption || post.text || '';

    if (ctx.message.photo) {
        post.media = ctx.message.photo[ctx.message.photo.length - 1].file_id;
        post.mediaType = 'photo';
    } else if (ctx.message.video) {
        post.media = ctx.message.video.file_id;
        post.mediaType = 'video';
    }

    await showPostPreview(ctx, post);
    return ctx.scene.enter('confirmPost', { post });
});

// Сцена подтверждения поста
const confirmPostScene = new Scenes.BaseScene('confirmPost');

confirmPostScene.enter(async (ctx) => {
    // Состояние уже содержит post данные из предыдущей сцены
});

confirmPostScene.action('publish_post', async (ctx) => {
    try {
        const post = ctx.scene.state.post;
        
        if (post.media) {
            const method = post.mediaType === 'photo' ? 'sendPhoto' : 'sendVideo';
            await ctx.telegram[method](
                CHANNEL_ID,
                post.media,
                { caption: post.text }
            );
        } else {
            await ctx.telegram.sendMessage(
                CHANNEL_ID,
                post.text
            );
        }
        
        await ctx.editMessageText('✅ Пост успешно опубликован в канале!');
    } catch (e) {
        console.error('Ошибка публикации:', e);
        await ctx.editMessageText('❌ Произошла ошибка при публикации поста. Попробуйте позже.');
    }
    return ctx.scene.leave();
});

confirmPostScene.action('cancel_post', async (ctx) => {
    await ctx.editMessageText('Создание поста отменено');
    return ctx.scene.leave();
});

confirmPostScene.action('edit_text', async (ctx) => {
    await ctx.editMessageText('Отправьте новый текст поста:');
    return ctx.scene.enter('createPost', { post: ctx.scene.state.post });
});

// Функция показа предпросмотра поста
async function showPostPreview(ctx, post) {
    const previewText = `📝 Предпросмотр поста:\n\n${post.text}\n\n───\nВсё верно? Подтвердите публикацию:`;
    
    const keyboard = Markup.inlineKeyboard([
        [
            Markup.button.callback('✅ Опубликовать', 'publish_post'),
            Markup.button.callback('❌ Отменить', 'cancel_post'),
        ],
        [Markup.button.callback('✏️ Редактировать текст', 'edit_text')],
    ]);
    
    try {
        if (ctx.callbackQuery) {
            await ctx.answerCbQuery();
        }

        if (post.media) {
            const method = post.mediaType === 'photo' ? 'sendPhoto' : 'sendVideo';
            await ctx[method](
                post.media,
                { caption: previewText, ...keyboard }
            );
        } else {
            await ctx.reply(previewText, keyboard);
        }
    } catch (e) {
        console.error('Ошибка показа предпросмотра:', e);
        await ctx.reply('Произошла ошибка при создании предпросмотра. Попробуйте снова.');
    }
}

// Настройка сцен
const stage = new Scenes.Stage([createPostScene, confirmPostScene]);
bot.use(session());
bot.use(stage.middleware());

// Проверка подписки
async function checkSubscription(ctx, next) {
    try {
        if (!REQUIRED_CHANNEL) return next();
        
        const member = await ctx.telegram.getChatMember(
            REQUIRED_CHANNEL,
            ctx.from.id
        );
        
        if (member.status === 'left' || member.status === 'kicked') {
            await ctx.reply(
                `Для использования бота необходимо подписаться на канал ${REQUIRED_CHANNEL}`,
                Markup.inlineKeyboard([
                    Markup.button.url('Подписаться', `https://t.me/${REQUIRED_CHANNEL.substring(1)}`),
                    Markup.button.callback('Проверить подписку', 'check_subscription'),
                ])
            );
            return;
        }
        
        return next();
    } catch (e) {
        console.error('Ошибка проверки подписки:', e);
        await ctx.reply('Произошла ошибка при проверке подписки. Попробуйте позже.');
    }
}

// Команды и обработчики
bot.command('start', checkSubscription, async (ctx) => {
    await ctx.reply(
        `Привет, ${ctx.from.first_name}! Нажми кнопку ниже, чтобы создать пост.`,
        Markup.inlineKeyboard([
            Markup.button.callback('Создать пост', 'create_post'),
        ])
    );
});

bot.action('check_subscription', checkSubscription, async (ctx) => {
    try {
        const member = await ctx.telegram.getChatMember(
            REQUIRED_CHANNEL,
            ctx.from.id
        );
        
        if (member.status === 'left' || member.status === 'kicked') {
            await ctx.answerCbQuery('Вы всё ещё не подписаны на канал!', { show_alert: true });
        } else {
            await ctx.answerCbQuery('Спасибо за подписку! Теперь вы можете создать пост.', { show_alert: true });
            await ctx.editMessageText(
                `Привет, ${ctx.from.first_name}! Нажми кнопку ниже, чтобы создать пост.`,
                Markup.inlineKeyboard([
                    Markup.button.callback('Создать пост', 'create_post'),
                ])
            );
        }
    } catch (e) {
        console.error('Ошибка проверки подписки:', e);
        await ctx.answerCbQuery('Произошла ошибка. Попробуйте позже.', { show_alert: true });
    }
});

bot.action('create_post', checkSubscription, async (ctx) => {
    await ctx.answerCbQuery();
    await ctx.scene.enter('createPost');
});

// Запуск бота
bot.launch()
    .then(() => console.log('Бот запущен'))
    .catch(err => console.error('Ошибка запуска бота:', err));

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));