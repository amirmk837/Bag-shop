// Pure state guards shared by payment services and their unit tests.
export const isOnlinePaymentCallbackReady = ({ paymentStatus, orderStatus }) =>
  paymentStatus === "REQUESTED" && orderStatus === "PENDING";

export const isBankTransferReceiptSubmissionReady = ({
  paymentStatus,
  submissionStatus,
  orderStatus,
  archivedAt,
}) =>
  ["CREATED", "REJECTED"].includes(paymentStatus) &&
  (submissionStatus == null || submissionStatus === "REJECTED") &&
  orderStatus === "PENDING" &&
  archivedAt == null;

export const isBankTransferReviewReady = ({
  submissionStatus,
  paymentStatus,
  orderStatus,
  archivedAt,
}) =>
  submissionStatus === "PENDING" &&
  paymentStatus === "UNDER_REVIEW" &&
  orderStatus === "PENDING" &&
  archivedAt == null;

export const getBankTransferReviewTransition = (decision) => {
  if (decision === "APPROVE") {
    return { submissionStatus: "APPROVED", paymentStatus: "PAID", orderStatus: "PAID" };
  }
  if (decision === "REJECT") {
    return { submissionStatus: "REJECTED", paymentStatus: "REJECTED", orderStatus: "PENDING" };
  }
  return null;
};
