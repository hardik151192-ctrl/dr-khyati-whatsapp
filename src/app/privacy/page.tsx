import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacy Policy · Dr. Khyati Patel",
  description: "How Dr. Khyati Patel's WhatsApp booking service uses and protects your information.",
};

/**
 * Public privacy policy, used as the Privacy Policy URL (and data deletion
 * instructions) in the Meta app settings. Keep it in line with what the code
 * actually does. The clinic should review the wording before go-live.
 */

const UPDATED = "19 December 2026";

const sections: { title: string; body: React.ReactNode }[] = [
  {
    title: "Who we are",
    body: (
      <p>
        This WhatsApp booking service is run by the clinic of Dr. Khyati Patel in India. It lets patients book,
        view and reschedule WhatsApp video consultations with Dr. Khyati Patel.
      </p>
    ),
  },
  {
    title: "What we collect",
    body: (
      <ul>
        <li>Your WhatsApp phone number and the messages you send to our booking number.</li>
        <li>Details you give us to book: your name, age, gender and a description of your symptoms.</li>
        <li>Your booking details: date and time, booking ID, case ID, visit type and fee.</li>
        <li>Payment status and the Razorpay payment reference. We never see or store your card, UPI or bank details.</li>
        <li>
          Whether you sent a medical report. We do <strong>not</strong> download or store report files; Dr. Khyati
          views them only inside WhatsApp.
        </li>
        <li>Private notes Dr. Khyati writes about your consultation.</li>
      </ul>
    ),
  },
  {
    title: "How we use it",
    body: (
      <ul>
        <li>To book, confirm and reschedule your consultation and to send you a payment link.</li>
        <li>To send booking confirmations and a reminder a few minutes before your video call.</li>
        <li>
          If you start a booking but do not finish it, to send you up to two reminder messages. Reply{" "}
          <strong>STOP</strong> at any time to stop them.
        </li>
        <li>So that Dr. Khyati can prepare for and follow up on your consultation.</li>
      </ul>
    ),
  },
  {
    title: "Who we share it with",
    body: (
      <>
        <p>We do not sell your information or use it for advertising. We share only what each service needs to work:</p>
        <ul>
          <li>
            <strong>Meta (WhatsApp)</strong>, which carries our messages.
          </li>
          <li>
            <strong>Razorpay</strong>, which processes payments in Indian Rupees.
          </li>
          <li>
            <strong>Google Calendar</strong>, where Dr. Khyati&apos;s appointment diary is kept (your name, phone,
            booking details and symptoms).
          </li>
          <li>
            <strong>Supabase</strong> and <strong>Vercel</strong>, which host our database and booking system.
          </li>
        </ul>
        <p>We may also share information where the law requires it.</p>
      </>
    ),
  },
  {
    title: "How long we keep it",
    body: (
      <p>
        We keep consultation records for as long as needed to care for you and to meet legal and medical
        record-keeping requirements in India. Contact details of people who never booked are deleted on request.
      </p>
    ),
  },
  {
    title: "Your choices and deleting your data",
    body: (
      <>
        <p>You can ask us to see, correct or delete your information at any time. To do this:</p>
        <ol>
          <li>Send a WhatsApp message to the clinic number you used to book, saying &quot;Delete my data&quot;.</li>
          <li>We will confirm your identity from your phone number.</li>
          <li>
            We will delete your details within 30 days, except records we must keep by law, and tell you when it is
            done.
          </li>
        </ol>
        <p>
          Reply <strong>STOP</strong> and our booking assistant will stop messaging you, including reminders to
          finish a booking. If you have a paid appointment, you will still get its confirmation and a reminder
          before the call. Reply <strong>START</strong> to use the booking assistant again.
        </p>
      </>
    ),
  },
  {
    title: "Keeping it safe",
    body: (
      <p>
        Your information is stored in a secured database that only Dr. Khyati&apos;s clinic can access, with
        password-protected sign-in. Messages travel through WhatsApp&apos;s official business service.
      </p>
    ),
  },
  {
    title: "Changes and contact",
    body: (
      <p>
        If this policy changes, we will update this page and the date below. For any question about your
        information, message the clinic on the WhatsApp number you used to book.
      </p>
    ),
  },
];

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-2xl px-5 py-10 text-slate-700 sm:py-14">
      <p className="text-sm font-semibold uppercase tracking-wide text-teal-700">Dr. Khyati Patel</p>
      <h1 className="mt-1 text-3xl font-bold text-slate-900">Privacy Policy</h1>
      <p className="mt-2 text-sm text-slate-500">WhatsApp consultation booking service · Last updated {UPDATED}</p>

      <div className="mt-8 space-y-8">
        {sections.map((s) => (
          <section key={s.title}>
            <h2 className="text-lg font-semibold text-slate-900">{s.title}</h2>
            <div className="mt-2 space-y-3 leading-relaxed [&_li]:mt-1.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5">
              {s.body}
            </div>
          </section>
        ))}
      </div>
    </main>
  );
}
