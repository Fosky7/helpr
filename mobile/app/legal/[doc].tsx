import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { tapFeedback } from "@/lib/device/haptics";
import { radius, spacing, usePalette } from "@/lib/theme";

interface LegalSection {
  heading: string;
  paragraphs: string[];
}

interface LegalDocument {
  slug: string;
  title: string;
  updated: string;
  intro: string;
  sections: LegalSection[];
}

const SUPPORT_EMAIL = "support@helpr.ng";

const DOCUMENTS: LegalDocument[] = [
  {
    slug: "terms",
    title: "Terms of Use",
    updated: "8 January 2026",
    intro:
      "Helpr is a community-powered bill-funding platform for people in Nigeria. These terms explain what Helpr is, what it is not, and what we expect from everyone who uses it.",
    sections: [
      {
        heading: "What Helpr is",
        paragraphs: [
          "Helpr helps people discover genuine, reviewed essential bills — electricity, healthcare, education, water and approved rent-related obligations — and contribute directly towards them in Nigerian naira.",
          "Helpr is not a bank, a lender, an investment platform, a cryptocurrency service or a general-purpose wallet. We do not pay interest, we do not lend money, and we do not convert currencies.",
        ],
      },
      {
        heading: "Your account",
        paragraphs: [
          "You must be at least 18 years old and give accurate information about yourself. You are responsible for keeping your sign-in details safe.",
          "We may ask you to verify your identity before you request help or contribute larger amounts. Verification records are reviewed by our team, and a verified account may still be suspended if we detect fraud or impersonation.",
        ],
      },
      {
        heading: "Contributions",
        paragraphs: [
          "A contribution is a voluntary gift towards a specific bill. Swiping right on a request only shows that you are interested; nothing is charged until you confirm an amount and complete payment on Paystack.",
          "Every payment is processed by Paystack, our only payment provider. All amounts are shown and charged in naira (NGN).",
          "A bill is counted as settled only after our team has paid the verified bill issuer and recorded the settlement. A fully funded bill is not yet a paid bill.",
        ],
      },
      {
        heading: "Requests for help",
        paragraphs: [
          "Only submit bills that are genuine and belong to you or someone you are helping with their consent. Never upload invented invoices, edited receipts or someone else's identity documents.",
          "We never pay unrestricted cash to a requester. Funds go to the verified bill issuer or service provider.",
        ],
      },
      {
        heading: "Suspension and closure",
        paragraphs: [
          "We may pause or close a request, refuse a settlement, or suspend an account where a submission looks duplicated, fraudulent or abusive. We record a reason for every decision.",
        ],
      },
      {
        heading: "Governing law",
        paragraphs: [
          "These terms are governed by the laws of the Federal Republic of Nigeria. Nothing here removes rights you have under Nigerian consumer protection law.",
        ],
      },
    ],
  },
  {
    slug: "privacy",
    title: "Privacy Notice",
    updated: "8 January 2026",
    intro:
      "Helpr handles financial hardship with care. This notice explains what we collect, what stays private, and the choices you have. It follows the Nigeria Data Protection Act 2023.",
    sections: [
      {
        heading: "What we collect",
        paragraphs: [
          "Account details: your email address, name, phone number, state and, if you add one, a profile photo.",
          "Bill details: the category, amount, bill issuer, due date and the explanation you write, plus any supporting photos or documents you attach.",
          "Payment details: the amount and status of your contributions. Card numbers and bank credentials are handled by Paystack and never reach Helpr.",
        ],
      },
      {
        heading: "What other people can see",
        paragraphs: [
          "Public request cards show only your first name or approved display name, your profile photo, the category, the amount, the explanation and how much has been funded.",
          "Identity documents, contact details, addresses, medical details, bill references and account numbers are never shown on public cards. Our database enforces this separation, not just the app.",
        ],
      },
      {
        heading: "Identity verification",
        paragraphs: [
          "When we ask you to verify your identity, we keep only the document type and the last four characters of the document number. The full number is never stored on our servers.",
          "Uploaded documents go into private storage that only you and our verification team can open, and every access is controlled by our access rules.",
        ],
      },
      {
        heading: "Sharing with Paystack",
        paragraphs: [
          "Paystack receives the payment details needed to charge your card and to send refunds back to your original payment method. We do not sell your data to anyone.",
        ],
      },
      {
        heading: "How long we keep records",
        paragraphs: [
          "Payment, settlement, refund and dispute history is kept intact and cannot be edited or deleted by staff, so that anyone who needs to check what happened can do so.",
          "You may ask us to correct your profile details or to close your account. Where we must keep a financial record, we keep it and restrict how it is used.",
        ],
      },
      {
        heading: "Your rights",
        paragraphs: [
          `You can ask for a copy of your personal data, correction of anything inaccurate, or deletion of data we are not required to keep, by writing to ${SUPPORT_EMAIL}.`,
        ],
      },
    ],
  },
  {
    slug: "refunds",
    title: "Refund & Cancellation Policy",
    updated: "8 January 2026",
    intro:
      "Every contribution is held until the bill it supports is settled with the verified bill issuer. This policy explains when money can come back to you.",
    sections: [
      {
        heading: "When Helpr refunds a contribution",
        paragraphs: [
          "If a request is rejected after contributions were already received, if the bill is cancelled or becomes ineligible, or if settlement to the issuer fails, we review the contribution for a refund.",
          "We also review refunds for duplicate charges, incorrect amounts and suspected fraud.",
        ],
      },
      {
        heading: "How to ask for a refund",
        paragraphs: [
          "Open the contribution in Activity and request a refund, or raise a report from the same screen. Give as much detail as you can — it helps us decide quickly.",
          "Our team records a decision and the reason for it. You will be notified when the status of your request changes.",
        ],
      },
      {
        heading: "How refunds are paid",
        paragraphs: [
          "Refunds are sent through Paystack back to the original payment method. Paystack and your bank control the final timeline, so we cannot promise that a refund is instant.",
          "Once Paystack confirms the refund has been completed, the status of your contribution shows the refunded amount. Until then, it shows as pending.",
        ],
      },
      {
        heading: "When a refund is declined",
        paragraphs: [
          "If the bill has already been settled with the verified issuer, the money has left Helpr and cannot be reversed. In that case we will show you the settlement evidence and explain the decision.",
          "A declined refund can be disputed. Opening a dispute never changes or deletes the original payment history.",
        ],
      },
    ],
  },
  {
    slug: "community",
    title: "Community & Dignity Guidelines",
    updated: "8 January 2026",
    intro:
      "Helpr works because people trust each other. These guidelines keep the platform safe and dignified for the people asking for help.",
    sections: [
      {
        heading: "Describe the need, not the person",
        paragraphs: [
          "Write about the bill and what it means for the household. Avoid sharing medical diagnoses, children's names, home addresses or any detail that could identify someone who did not consent.",
        ],
      },
      {
        heading: "Use real evidence only",
        paragraphs: [
          "Photograph the bill you actually received, with the amount and the provider visible. Never photograph card numbers, bank statements or someone else's document.",
        ],
      },
      {
        heading: "One bill, one request",
        paragraphs: [
          "Do not submit the same invoice twice, or ask two accounts to submit it. We check for duplicates and will pause requests that look duplicated.",
        ],
      },
      {
        heading: "Contributions are gifts, not transactions",
        paragraphs: [
          "People give what they can. Never pressure a donor for more, promise anything in return, or ask the platform to move money between people outside a bill.",
        ],
      },
      {
        heading: "Report anything that looks wrong",
        paragraphs: [
          "If a request looks fraudulent or impersonated, raise a report from the request or from your profile. Reports are confidential and are reviewed by our team.",
        ],
      },
    ],
  },
  {
    slug: "support",
    title: "Help & Support",
    updated: "8 January 2026",
    intro:
      "We are a small team in Nigeria and we answer every message. Here is the quickest way to reach us and what to include.",
    sections: [
      {
        heading: "Contact us",
        paragraphs: [
          `Email ${SUPPORT_EMAIL} for account, payment, refund and verification questions. We aim to reply within two working days.`,
          "For anything that looks like fraud or impersonation, put the word URGENT in the subject line and tell us the request or contribution involved.",
        ],
      },
      {
        heading: "Payments and refunds",
        paragraphs: [
          "Contributions are charged in naira through Paystack. If your payment succeeded but the request still shows as unfunded, open the contribution in Activity — the status comes from our server, not from the payment screen.",
          "Refunds are requested from the contribution itself, so we always have the payment reference attached to your request.",
        ],
      },
      {
        heading: "Identity verification",
        paragraphs: [
          "We only ever ask for the document type and the last four characters of the number, plus a clear photo of the document. Never send a full NIN or BVN by email.",
        ],
      },
      {
        heading: "What to include",
        paragraphs: [
          "Your account email, the reference shown on the contribution or request, a short description of what happened, and screenshots if they help.",
        ],
      },
      {
        heading: "If you cannot unlock a local wallet",
        paragraphs: [
          "Helpr does not hold a wallet on your phone. If you have forgotten the password to a wallet you created elsewhere, no one — including Helpr — can recover it from device storage.",
        ],
      },
    ],
  },
];

function findDocument(slug: string | undefined): LegalDocument | null {
  if (!slug) return null;
  const wanted = slug.trim().toLowerCase();
  return DOCUMENTS.find((doc) => doc.slug === wanted) ?? null;
}

export default function LegalDocumentScreen() {
  const palette = usePalette();
  const params = useLocalSearchParams();
  const raw = params.doc;
  const slug = Array.isArray(raw) ? raw[0] : raw;
  const document = findDocument(slug);

  function goBack() {
    tapFeedback();
    router.back();
  }

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]} edges={["top", "bottom"]}>
      <View style={[styles.header, { borderBottomColor: palette.border }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={goBack}
          hitSlop={10}
          style={({ pressed }) => [
            styles.backButton,
            { backgroundColor: palette.surface, borderColor: palette.border },
            pressed && styles.pressed,
          ]}
        >
          <Ionicons name="chevron-back" size={20} color={palette.text} />
        </Pressable>
        <Text accessibilityRole="header" numberOfLines={1} style={[styles.headerTitle, { color: palette.text }]}>
          {document ? document.title : "Document"}
        </Text>
        <View style={styles.headerSpacer} />
      </View>

      {document ? (
        <ScrollView
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
          accessibilityLabel={`${document.title} document`}
        >
          <Text accessibilityRole="header" style={[styles.title, { color: palette.text }]}>
            {document.title}
          </Text>
          <Text style={[styles.updated, { color: palette.muted }]}>Last updated {document.updated}</Text>

          <View style={[styles.introCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={[styles.intro, { color: palette.text }]}>{document.intro}</Text>
          </View>

          {document.sections.map((section) => (
            <View key={section.heading} style={styles.section}>
              <Text accessibilityRole="header" style={[styles.heading, { color: palette.text }]}>
                {section.heading}
              </Text>
              {section.paragraphs.map((paragraph, index) => (
                <Text
                  key={`${section.heading}-${index}`}
                  style={[styles.paragraph, { color: palette.muted }]}
                >
                  {paragraph}
                </Text>
              ))}
            </View>
          ))}

          <View style={[styles.footerCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={[styles.footerText, { color: palette.muted }]}>
              Questions about this document? Write to {SUPPORT_EMAIL} and we will answer.
            </Text>
          </View>
        </ScrollView>
      ) : (
        <View style={styles.emptyWrap}>
          <Ionicons name="document-text-outline" size={40} color={palette.muted} />
          <Text accessibilityRole="header" style={[styles.emptyTitle, { color: palette.text }]}>
            We could not find that document
          </Text>
          <Text style={[styles.emptyBody, { color: palette.muted }]}>
            The page you asked for is not available. You can read our Terms of Use, Privacy Notice,
            Refund Policy, Community Guidelines or Help page from your profile.
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go back to the previous screen"
            onPress={goBack}
            style={({ pressed }) => [
              styles.emptyButton,
              { backgroundColor: palette.primary },
              pressed && styles.pressed,
            ]}
          >
            <Text style={[styles.emptyButtonText, { color: palette.onPrimary }]}>Go back</Text>
          </Pressable>
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitle: { flex: 1, fontSize: 16, fontWeight: "700", textAlign: "center" },
  headerSpacer: { width: 40 },
  pressed: { opacity: 0.7 },
  content: { padding: spacing.md, paddingBottom: spacing.xl, gap: spacing.md },
  title: { fontSize: 26, fontWeight: "700" },
  updated: { fontSize: 13 },
  introCard: { borderRadius: radius.lg, borderWidth: 1, padding: spacing.md },
  intro: { fontSize: 15, lineHeight: 23 },
  section: { gap: spacing.xs },
  heading: { fontSize: 17, fontWeight: "700", marginTop: spacing.sm },
  paragraph: { fontSize: 15, lineHeight: 23 },
  footerCard: { borderRadius: radius.lg, borderWidth: 1, padding: spacing.md, marginTop: spacing.sm },
  footerText: { fontSize: 13, lineHeight: 20 },
  emptyWrap: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: spacing.lg,
    gap: spacing.sm,
  },
  emptyTitle: { fontSize: 20, fontWeight: "700", textAlign: "center" },
  emptyBody: { fontSize: 15, lineHeight: 22, textAlign: "center" },
  emptyButton: {
    marginTop: spacing.sm,
    minHeight: 48,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.md,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyButtonText: { fontSize: 15, fontWeight: "600" },
});
