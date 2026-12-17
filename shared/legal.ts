import type { AppLocale } from './preferences';
import siteConfig from './public-site-config.json';

export const CURRENT_LEGAL_VERSION = '2026-12-17';
// Public identity shared by the bundled document and the published HTML.
export const APP_NAME = siteConfig.appName;
export const LEGAL_PRODUCT_NAME_ZH = siteConfig.productNameZh;
export const LEGAL_PRODUCT_NAME_EN = siteConfig.productNameEn;
export const LEGAL_OPERATOR_NAME = siteConfig.legalOperatorName;
export const LEGAL_CONTACT_EMAIL = siteConfig.legalContactEmail;

export type LegalDocumentType = 'terms' | 'privacy';

type LegalSection = {
  heading: string;
  paragraphs: readonly string[];
};

export type LegalDocument = {
  title: string;
  effectiveDate: string;
  sections: readonly LegalSection[];
};

const documents: Record<AppLocale, Record<LegalDocumentType, LegalDocument>> = {
  zh: {
    terms: {
      title: '用户协议',
      effectiveDate: '生效日期：2026 年 12 月 17 日',
      sections: [
        {
          heading: '一、账号归属',
          paragraphs: [
            '账号使用权归完成注册的用户本人。用户应使用本人可正常接收邮件的邮箱注册，并妥善保管密码和验证码。',
            '用户不得出借、出租、转让或出售账号。因用户主动泄露登录信息造成的损失，由用户自行承担；发现账号异常时，请及时通过反馈功能联系我们。',
          ],
        },
        {
          heading: '二、使用规范',
          paragraphs: [
            '如使用可选的 DeepSeek 问答与练习，请使用自己的密钥。本应用不收取 AI 费用，DeepSeek 可能按用量收费。回答由 AI 生成，可能有误，请核对原文。回答旁、复制文本及分享图片会注明 AI 生成，导出的 AI 图片还写入文件元数据标识。请保留标识，禁止恶意删除、篡改、伪造或隐匿标识。发现不当内容可使用回答旁的举报入口或通过“我的”反馈。',
            '用户应遵守法律法规，不得利用本 App 发布违法、有害、侮辱、骚扰、欺诈或侵害他人权益的内容。',
            '用户不得攻击服务、绕过访问限制、批量抓取数据、干扰其他用户使用，或以任何方式破坏 App 与服务的正常运行。',
          ],
        },
        {
          heading: '三、封禁规则',
          paragraphs: [
            '出现违法违规、恶意攻击、滥用接口、骚扰他人、传播有害内容或其他严重破坏服务秩序的行为时，我们可视情节采取警告、限制功能、临时封禁或永久封禁。',
            '紧急或严重情形可直接封禁；其他情形会尽量先行提醒。用户可通过反馈功能提交申诉，我们会根据账号记录进行复核。',
          ],
        },
      ],
    },
    privacy: {
      title: '隐私政策',
      effectiveDate: '更新日期及生效日期：2026 年 12 月 17 日',
      sections: [
        {
          heading: '一、适用范围与运营主体',
          paragraphs: [
            `${LEGAL_PRODUCT_NAME_ZH}由${LEGAL_OPERATOR_NAME}（以下简称“我们”）运营。本政策独立适用于${LEGAL_PRODUCT_NAME_ZH} App 及其配套账号、学习同步和音频服务。`,
            `请在使用前仔细阅读本政策。你可随时在 App“我的 → 关于 → 隐私政策”中查阅；如有疑问或需行使个人信息相关权利，请联系 ${LEGAL_CONTACT_EMAIL}。`,
          ],
        },
        {
          heading: '二、信息种类与使用目的',
          paragraphs: [
            '账号与验证：注册、登录和账号管理需要邮箱地址、密码及验证码；昵称为可选信息，用于账号显示。密码仅以不可逆哈希值保存，不保存明文密码。发送邮件验证码时，邮箱地址会交由邮件服务处理。',
            '短信验证：仅在该功能开放且你主动选择短信验证时，使用你提供的中国大陆手机号发送和核验验证码；服务端保存邮箱、手机号的哈希、验证状态和有效期，不将手机号明文保存为账号资料。',
            '学习与同步：为保存学习进度、安排复习和展示统计，服务器保存与账号关联的词库选择、学习偏好、复习评分、学习活动和时间、收藏单词、收藏句子及你主动填写的单词笔记。',
            '反馈与服务：你提交反馈时，我们处理反馈内容及你提供的联系信息，以排查问题并回复；账号通知的已读状态用于显示未读消息。网络请求的 IP 地址用于安全验证和频率限制，版本及平台信息用于检查应用更新。',
            '本地内容：任务目录、搜索、正文和游戏设定通过随包及本地数据读取，任务搜索关键词不发送至任务搜索接口。实际音频播放按需向服务器请求音频文件；登录状态、学习缓存、播放历史、设置和音频缓存保存在本机应用沙箱中。',
          ],
        },
        {
          heading: '三、权限与第三方处理',
          paragraphs: [
            'AI 问答与练习默认关闭。单独同意后，你发起提问、练习或重试时，设备会通过加密连接向杭州深度求索人工智能基础技术研究有限公司（DeepSeek）发送用于鉴权的 API Key、问题或作答、相关历史、学习资料摘录和已启用的记忆与偏好，用于检索规划及生成回答。一次提问可能多次请求。请勿输入敏感信息。第三方处理规则见 https://cdn.deepseek.com/policies/zh-CN/deepseek-open-platform-privacy-policy.html 。密钥在当前设备按账号加密保存，不上传至我们的服务器。在“我的 → AI”关闭可撤回授权并停止新调用，清除配置可删除本机密钥。本机对话、记忆和回复缓存可单独管理。拒绝或撤回不影响普通学习。提交举报时请勿附上密钥。',
            'App 使用网络连接提供登录、账号同步、内容更新和音频下载，在应用沙箱中存储资料及缓存。音频播放不需要录音权限。我们不会为了任务搜索读取通讯录、位置或沙箱之外的个人文件。',
            '邮件验证码通过配置的邮件服务发送；如启用阿里云短信验证，会将手机号及验证请求交由阿里云短信服务处理，用于发送和校验短信。基础设施服务商按提供服务所需处理相应信息。我们不出售你的个人信息，不将学习记录用于第三方广告营销。',
            '如未来新增个人信息处理目的、信息种类、权限或第三方服务，我们将更新本政策并按适用要求告知和征求同意。',
          ],
        },
        {
          heading: '四、保存与保护',
          paragraphs: [
            '账号资料和与账号关联的学习数据，在账号存续期间为提供服务而保存。邮件验证码有效期为 10 分钟，短信验证码有效期为 5 分钟；验证码到期即不可用于验证，有效期不代表相关记录已从数据库物理删除。',
            '我们通过密码哈希、身份验证和访问限制等措施保护信息。本机登录凭证使用系统安全存储；其他设置及缓存保存在应用沙箱内。任何系统都无法保证绝对安全，如发现账号异常请及时联系我们。',
          ],
        },
        {
          heading: '五、个人信息权利与账号注销',
          paragraphs: [
            '你可在“我的”顶部账号卡片中查看邮箱、修改昵称和密码，并在相应页面管理学习偏好、收藏及笔记。需要查阅、复制、更正、删除个人信息或撤回同意时，可通过联系邮箱向我们提出请求；我们会核实身份并反馈处理结果。',
            '注销路径：“我的 → 顶部账号卡片 → 账户管理 → 删除账号”。输入当前密码，再确认“永久删除”。网络或验证失败时会显示错误，请按提示重试；仅退出登录或卸载 App 不等于注销账号。',
            '注销成功后，账号及数据库中与其关联的学习、收藏、偏好、笔记、反馈等记录将被删除，本机登录状态和账号缓存将清理，账号不能恢复。公共随包内容和其余沙箱文件可随卸载 App 删除。',
            '验证码记录、安全记录或备份不一定随账号关联记录同步删除。依法需要保留或技术上无法立即删除的信息，我们仅作必要保存及安全保护，并依法处理，不再用于日常账号服务。',
          ],
        },
        {
          heading: '六、未成年人信息保护',
          paragraphs: [
            '未成年人应在监护人的指导下阅读本政策。涉及不满十四周岁儿童的个人信息，应事先取得监护人同意并适用专门的个人信息处理规则。',
            `如涉及不满十四周岁儿童注册、提供信息，或监护人认为我们未经其同意处理了儿童信息，请在提供信息前或发现问题时联系 ${LEGAL_CONTACT_EMAIL}，我们会核实并处理相关保护及删除请求。`,
          ],
        },
        {
          heading: '七、政策更新与联系我们',
          paragraphs: [
            'App 内与公开政策链接使用相同版本的独立隐私政策。政策更新时会标明日期；涉及个人信息处理的重要变更，将提示你重新阅读并按要求征求同意。',
            `运营主体：${LEGAL_OPERATOR_NAME}。隐私问题及权利请求联系邮箱：${LEGAL_CONTACT_EMAIL}。`,
          ],
        },
      ],
    },
  },
  en: {
    terms: {
      title: 'User Agreement',
      effectiveDate: 'Effective: December 17, 2026',
      sections: [
        {
          heading: '1. Account ownership',
          paragraphs: [
            'The registered user owns the right to use the account and must use an email address they control and protect their password and verification codes.',
            'Accounts may not be lent, rented, transferred, or sold. Please contact us through Feedback if you notice suspicious account activity.',
          ],
        },
        {
          heading: '2. Acceptable use',
          paragraphs: [
            'Optional DeepSeek tutoring uses your own key. We do not charge for AI. DeepSeek may charge for usage. Verify AI-generated replies against the source. Replies, copied answers and shared images carry visible AI labels. Exported AI images also carry metadata. Preserve these labels and never remove, alter, forge or conceal them. Report harmful answers using the flag or the feedback form.',
            'Do not use the App for unlawful, harmful, abusive, fraudulent, or rights-infringing content or conduct.',
            'Do not attack the service, bypass access controls, scrape data in bulk, disrupt other users, or interfere with normal operation.',
          ],
        },
        {
          heading: '3. Suspension and bans',
          paragraphs: [
            'We may warn, restrict, temporarily suspend, or permanently ban accounts involved in illegal conduct, attacks, API abuse, harassment, harmful content, or serious service disruption.',
            'Urgent or severe cases may be banned immediately. Appeals can be submitted through Feedback and will be reviewed against account records.',
          ],
        },
      ],
    },
    privacy: {
      title: 'Privacy Policy',
      effectiveDate: 'Updated and effective: December 17, 2026',
      sections: [
        {
          heading: '1. Scope and operator',
          paragraphs: [
            `${LEGAL_PRODUCT_NAME_EN} is operated by ${LEGAL_OPERATOR_NAME} (the operator). This standalone policy applies to the App and its account, study synchronization and audio services.`,
            `Read this policy before use. It remains accessible under My account → About → Privacy Policy. Contact ${LEGAL_CONTACT_EMAIL} for privacy questions or requests.`,
          ],
        },
        {
          heading: '2. Information and purposes',
          paragraphs: [
            'Account and verification: we process your email, password and verification code for registration, sign-in and account management. Your optional nickname is used for account display. Passwords are stored only as irreversible hashes. Your email is processed by the mail service when a verification email is sent.',
            'SMS verification: when available and chosen by you, your mainland China phone number is used to send and verify a code. The server stores your email, a phone hash, verification status and expiry, rather than saving the plain phone number as account profile data.',
            'Study synchronization: account-linked deck selections, preferences, review ratings, study activity and times, saved words and sentences, and notes you submit are stored to preserve progress, schedule reviews and display statistics.',
            'Feedback and service: we process feedback and contact details you submit to investigate and respond, and notification read status to display unread messages. Request IP addresses support security and rate limits; platform and version information support update checks.',
            'Local content: quest catalog, search, text and game settings use bundled and local data. Quest search keywords are not sent to the quest search API. Audio files are requested from the server on demand. Sign-in state, study caches, playback history, settings and cached audio are stored in the App sandbox.',
          ],
        },
        {
          heading: '3. Permissions and service providers',
          paragraphs: [
            'AI is off by default. With your separate consent, questions, exercises and retries send your API key for authentication and relevant inputs, conversation history, learning excerpts, enabled memories and preferences directly over HTTPS to Hangzhou DeepSeek Artificial Intelligence Basic Technology Research Co., Ltd. for retrieval planning and replies. A turn may involve several calls. Avoid sensitive data. See https://cdn.deepseek.com/policies/zh-CN/deepseek-open-platform-privacy-policy.html for processing details. Keys are encrypted locally per account and never sent to our servers. Turn AI off to withdraw consent and stop new calls, or clear settings to delete the key. Local conversations, memory and cached responses are managed separately. Regular study remains available. Never include keys in reports.',
            'Network access supports accounts, synchronization, content updates and audio downloads. Content and caches are stored in the App sandbox. Audio playback does not require microphone access. Quest search does not read contacts, location or personal files outside the sandbox.',
            'Verification emails are sent through the configured mail service. When Alibaba Cloud SMS verification is enabled, phone numbers and verification requests are processed by that service to send and verify codes. Infrastructure providers process information necessary to provide their services. We do not sell personal information or use study records for third-party advertising.',
            'New processing purposes, information types, permissions or service providers will be disclosed through policy updates and consent where required.',
          ],
        },
        {
          heading: '4. Retention and protection',
          paragraphs: [
            'Account and study data are retained to provide services while the account exists. Email codes expire after 10 minutes and SMS codes after 5 minutes. Expiry prevents verification but does not mean the database record has been physically deleted.',
            'We use password hashing, authentication and access restrictions. Sign-in credentials use system secure storage; other settings and caches use the App sandbox. No system can guarantee absolute security. Contact us if you notice account issues.',
          ],
        },
        {
          heading: '5. Your rights and account deletion',
          paragraphs: [
            'Use the account card under My account to view your email and change your nickname or password. Manage preferences, favorites and notes on their respective screens. Contact us to request access, copies, correction, deletion or withdrawal of consent; we will verify your identity and respond.',
            'Deletion path: My account → top account card → Account → Delete account. Enter your current password and confirm permanent deletion. Network or verification failures display an error and can be retried. Signing out or uninstalling the App does not delete the account.',
            'Successful deletion removes the account and database records linked to it, including study, favorites, preferences, notes and feedback, and clears local sign-in state and account caches. The account cannot be restored. Public bundled content and remaining sandbox files can be removed by uninstalling the App.',
            'Verification records, security records and backups may not be deleted together with account-linked records. Information that must be retained by law or cannot immediately be deleted for technical reasons is limited to necessary storage and protection and is no longer used for ordinary account services.',
          ],
        },
        {
          heading: '6. Minors',
          paragraphs: [
            'Minors should read this policy with their guardian. Processing information of children under 14 requires prior guardian consent and dedicated processing rules.',
            `For a child under 14 registering or providing information, contact ${LEGAL_CONTACT_EMAIL} before providing information. Guardians who believe information was processed without their consent may contact us for investigation, protection and deletion requests.`,
          ],
        },
        {
          heading: '7. Updates and contact',
          paragraphs: [
            'The App and public policy link use the same version of this standalone policy. Updates identify their date. Important changes to personal information processing prompt renewed reading and consent where required.',
            `Operator: ${LEGAL_OPERATOR_NAME}. Privacy contact: ${LEGAL_CONTACT_EMAIL}.`,
          ],
        },
      ],
    },
  },
};

export function getLegalDocument(locale: AppLocale, type: LegalDocumentType): LegalDocument {
  return documents[locale][type];
}
