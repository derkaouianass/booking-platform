# منصة حجز المواعيد (النسخة الأولى)

منصة يحصل فيها كل محل (حلاق، عيادة، مدرب) على رابط حجز خاص به. السوق الأول: المغرب.

هذا المستودع هو **المرحلة الأولى**: مونوليث مقسّم إلى وحدات (Modular Monolith) بـ NestJS وPostgreSQL، مصمم ليُفصل لاحقا إلى خدمات مصغّرة دون إعادة كتابة.

## ما يوجد الآن

| الوحدة | المسؤولية | مخطط قاعدة البيانات |
|---|---|---|
| Identity | رموز OTP عبر الهاتف، الجلسات (JWT)، أدوار المالك والموظف | `identity` |
| Business | المحلات (Tenants)، الخدمات، الموظفون، ساعات العمل، العطل | `business` |
| Availability | حساب الأوقات المتاحة من ساعات العمل والعطل والحجوزات | (يقرأ فقط) |
| Booking | إنشاء الحجز وإلغاؤه، تقويم المالك | `booking` |

ناقل أحداث داخلي (`EventBus`) يطلق `BookingCreated` و`BookingCancelled`. الوحدات تعتمد على الواجهة المجردة فقط، فيمكن استبدال التنفيذ بـ RabbitMQ أو NATS لاحقا دون لمس أي وحدة.

## القرارات التقنية الأساسية

1. **منع الحجز المزدوج في قاعدة البيانات، لا في الكود.** جدول `booking.bookings` عليه قيد
   `EXCLUDE USING gist (staff_id WITH =, period WITH &&) WHERE (status <> 'cancelled')`.
   الفترات نصف مفتوحة `[start, end)`، فموعد 10:00 إلى 10:30 لا يتعارض مع 10:30 إلى 11:00. الحجز الملغى يحرر وقته تلقائيا.
   الاختبارات تطلق 20 طلبا متزامنا على نفس الوقت: ينجح واحد فقط ويحصل الباقون على `409 SLOT_TAKEN`.
2. **كل الأوقات المطلقة بتوقيت UTC** (`timestamptz`). ساعات العمل الأسبوعية وحدها تُخزن بالتوقيت المحلي مع المنطقة الزمنية للمحل (`Africa/Casablanca` افتراضيا) لأنها قاعدة متكررة لا لحظة محددة، وتُحول إلى UTC يوما بيوم.
   مثال حي: عاد المغرب إلى توقيت غرينتش الدائم في 20 سبتمبر 2026، فالساعة 09:00 محليا كانت 08:00Z في ماي 2026 وأصبحت 09:00Z في دجنبر. الاختبارات تغطي الحالتين. لذلك يجب تحديث صورة Docker وNode باستمرار للحصول على أحدث بيانات tzdata.
3. **مخطط مستقل لكل وحدة ولا مفاتيح أجنبية بين المخططات**، حتى يمكن نقل أي وحدة إلى قاعدة بيانات خاصة بها.
4. **الحجز بدون حساب**: يتحقق الزبون من رقمه برمز OTP، وتُوحَّد الأرقام المغربية إلى صيغة E.164 (`0612345678` ← `+212612345678`).
5. **الأسعار بالسنتيم** (`price_cents`، العملة `MAD`)، ويُحفظ سعر الخدمة في الحجز وقت إنشائه.

## التشغيل المحلي

### المتطلبات
- Node.js 22.12 أو أحدث، وpnpm 10 (`corepack enable` ثم `corepack prepare pnpm@10.28.0 --activate`)
- Docker Desktop لتشغيل PostgreSQL وRedis، أو PostgreSQL مثبت على جهازك

### البدء السريع على Windows (PowerShell)

```powershell
git clone https://github.com/derkaouianass/booking-platform.git
cd booking-platform
pnpm install
copy .env.example .env
pnpm db:up        # يشغل PostgreSQL على المنفذ 5433 وRedis (Docker Desktop يجب أن يكون مفتوحا)
pnpm seed         # ينشئ محلا تجريبيا: salon-demo
pnpm dev          # يشغل الخادم ويعيد تشغيله تلقائيا عند كل تعديل
```

ثم افتح في المتصفح:
- http://localhost:3000/health
- http://localhost:3000/v1/public/tenants/salon-demo

على macOS أو Linux نفس الأوامر، مع `cp .env.example .env` بدل `copy`.

### ملاحظات
- **PostgreSQL في Docker يعمل على المنفذ 5433** وليس 5432، حتى لا يتعارض مع PostgreSQL مثبت مسبقا على الجهاز. هذا التعارض هو سبب خطأ `password authentication failed for user "postgres"`.
- **تستعمل PostgreSQL مثبتا على جهازك بدل Docker؟** ضع اسم المستخدم وكلمة المرور والمنفذ الصحيحة في `DATABASE_URL` و`TEST_DATABASE_URL` داخل ملف `.env`، ثم أنشئ قاعدة `booking` قبل التشغيل.
- يُقرأ ملف `.env` تلقائيا، ومتغيرات البيئة الفعلية لها الأولوية عليه.
- رمز OTP يظهر في سجل الخادم (لا يُرسل عبر واتساب بعد). رقم صاحب المحل التجريبي: `0600000001`.
- الأفضل استعمال `git clone` بدل تحميل ملف ZIP، حتى تحصل على التحديثات بـ `git pull`.

### الاختبارات

```powershell
pnpm test   # يحذف قاعدة booking_test ويعيد إنشاءها في كل تشغيل
```

### الأوامر المتاحة

| الأمر | الوظيفة |
|---|---|
| `pnpm db:up` / `pnpm db:down` | تشغيل أو إيقاف PostgreSQL وRedis في Docker |
| `pnpm dev` | تشغيل الخادم مع إعادة التشغيل التلقائي |
| `pnpm seed` | إنشاء المحل التجريبي (لا يكرره إن كان موجودا) |
| `pnpm migrate` | تطبيق ترحيلات قاعدة البيانات يدويا (الخادم يطبقها عند بدايته) |
| `pnpm test` | الاختبارات |
| `pnpm build` | بناء نسخة الإنتاج |

تشغيل كل شيء داخل Docker (كما على الخادم): `docker compose up -d --build`.

## واجهة البرمجة (v1)

| الطريقة | المسار | الوصف |
|---|---|---|
| POST | `/v1/auth/otp/request` | إرسال رمز إلى الهاتف (3 طلبات كحد أقصى كل 10 دقائق) |
| POST | `/v1/auth/otp/verify` | التحقق وإرجاع رمز الجلسة |
| POST | `/v1/tenants` | إنشاء محل (المستخدم الحالي يصبح المالك) |
| POST | `/v1/tenants/:id/services` | إضافة خدمة (المدة والسعر) |
| POST | `/v1/tenants/:id/staff` | إضافة موظف وخدماته |
| PUT | `/v1/tenants/:id/staff/:staffId/working-hours` | ساعات العمل الأسبوعية (بالتوقيت المحلي) |
| POST | `/v1/tenants/:id/staff/:staffId/time-off` | عطلة أو غياب |
| GET | `/v1/tenants/:id/bookings?from&to` | تقويم المالك |
| POST | `/v1/tenants/:id/bookings/:bookingId/cancel` | إلغاء من طرف المحل |
| GET | `/v1/public/tenants/:slug` | بيانات صفحة الحجز العامة |
| GET | `/v1/public/tenants/:slug/availability?serviceId&date` | الأوقات المتاحة ليوم محلي |
| POST | `/v1/public/tenants/:slug/bookings` | حجز (يتطلب رمز OTP للزبون) |
| POST | `/v1/public/bookings/:id/cancel` | إلغاء من طرف الزبون |

## الخطوات التالية المقترحة

1. وحدة Notifications: مرسل OTP وتذكيرات واتساب (24 ساعة وساعتان) عبر WhatsApp Business Cloud API، مع جدول Outbox لضمان عدم ضياع الأحداث.
2. صفحة الحجز العامة ولوحة التحكم بـ Next.js (PWA، بالعربية والفرنسية).
3. حجز مؤقت للموعد في Redis أثناء إتمام الحجز، وحدود الطلبات على مستوى الـ Gateway.
4. صلاحيات الموظف (رؤية تقويمه فقط).
