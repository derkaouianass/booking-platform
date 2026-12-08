# منصة حجز المواعيد (النسخة الأولى)

منصة يحصل فيها كل محل (حلاق، عيادة، مدرب) على رابط حجز خاص به. السوق الأول: المغرب.

هذا المستودع هو **المرحلة الأولى**: مونوليث مقسّم إلى وحدات (Modular Monolith) بـ NestJS وPostgreSQL، مصمم ليُفصل لاحقا إلى خدمات مصغّرة دون إعادة كتابة.

## ما يوجد الآن

| الوحدة | المسؤولية | مخطط قاعدة البيانات |
|---|---|---|
| Identity | رموز OTP عبر الهاتف، الجلسات (JWT)، أدوار المالك والموظف | `identity` |
| Business | المحلات (Tenants)، الخدمات، الموظفون، ساعات العمل، العطل | `business` |
| Availability | حساب الأوقات المتاحة من ساعات العمل والعطل والحجوزات | (يقرأ فقط) |
| Booking | إنشاء الحجز وإلغاؤه، تقويم المالك، جدول Outbox للأحداث | `booking` |
| Notifications | تذكيرات واتساب قبل الموعد بـ 24 ساعة وبساعتين، مع SMS احتياطي. تستمع للأحداث فقط | `notifications` |

ناقل أحداث داخلي (`EventBus`) يطلق `BookingCreated` و`BookingCancelled`. الوحدات تعتمد على الواجهة المجردة فقط، فيمكن استبدال التنفيذ بـ RabbitMQ أو NATS لاحقا دون لمس أي وحدة.

### الرسائل (واتساب وSMS)

- `shared/messaging`: واجهتان `WhatsAppChannel` و`SmsChannel`، وخدمة `Messenger` تجرب واتساب أولا ثم SMS إن رفض واتساب الرسالة. الاختبارات تستعمل قنوات وهمية في الذاكرة.
- **OTP**: قالب مصادقة واتساب مع زر نسخ الرمز. يقبل الطلب `locale` (`ar` أو `fr`) و`channel` (`whatsapp` أو `sms`). إن فشلت كل القنوات يرجع `503 OTP_NOT_DELIVERED`.
- **التذكيرات**: عند `BookingCreated` تُسجَّل رسالتان في `notifications.scheduled_messages`، ويرسلهما مُرسِل دوري في وقتهما. عند `BookingCancelled` تُلغى الرسائل المعلقة، فالحجز الملغى لا يصله أي تذكير. الحجز قبل أقل من 24 ساعة يصله تذكير الساعتين فقط. التذكير المتأخر جدا (بعد توقف الخادم مثلا) يُعلَّم `expired` ولا يُرسل. الأخطاء المؤقتة تُعاد حتى 5 مرات.
- **لا ضياع للأحداث**: الحجز وحدثه يُكتبان في نفس المعاملة (`booking.outbox`)، ثم يُنشر الحدث ولا يُعلَّم منشورا إلا بعد نجاح كل المستمعين. المستمعون متساوو الأثر (Idempotent).
- خطوات إعداد حساب Meta والقوالب بالعربية والدارجة والفرنسية: [docs/whatsapp-setup.md](docs/whatsapp-setup.md).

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

## التشغيل

```bash
# المتطلبات: Node 22.12+، pnpm 10، PostgreSQL 16 (أو Docker)
pnpm install
docker compose up -d postgres redis
pnpm build && DATABASE_URL=postgres://booking:booking@localhost:5432/booking pnpm --filter @booking/api start
```

أو كل شيء عبر Docker: `docker compose up -d --build` ثم `curl localhost:3000/health`.

### الاختبارات

```bash
# تحتاج PostgreSQL على localhost، وتنشئ قاعدة booking_test من الصفر في كل تشغيل
TEST_DATABASE_URL=postgres://booking:booking@localhost:5432/booking_test pnpm test
```

## واجهة البرمجة (v1)

| الطريقة | المسار | الوصف |
|---|---|---|
| POST | `/v1/auth/otp/request` | إرسال رمز عبر واتساب أو SMS (`channel`, `locale` اختياريان؛ 3 طلبات كحد أقصى كل 10 دقائق) |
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

1. إعداد حساب Meta والقوالب (انظر [docs/whatsapp-setup.md](docs/whatsapp-setup.md))، ثم Webhook حالات واتساب وربط مزود SMS.
2. صفحة الحجز العامة ولوحة التحكم بـ Next.js (PWA، بالعربية والفرنسية).
3. حجز مؤقت للموعد في Redis أثناء إتمام الحجز، وحدود الطلبات على مستوى الـ Gateway.
4. صلاحيات الموظف (رؤية تقويمه فقط).
