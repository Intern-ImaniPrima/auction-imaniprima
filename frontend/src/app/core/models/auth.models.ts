import {
  DocumentType,
  NotificationType,
  RoleName,
  UserStatus,
  VerificationRequestStatus,
  VerificationStatus,
} from './common.models';

export interface User {
  id: string;
  name: string;
  email: string;
  phone?: string | null;
  emailVerifiedAt?: string | null;
  verificationStatus: VerificationStatus;
  status: UserStatus;
  roles: RoleName[];
  mfaEnabled?: boolean;
  mfaEnrollmentRequired?: boolean;
}

export interface AuthData {
  user: User;
  tokens: {
    accessToken: string;
    refreshToken?: string;
    tokenType: 'Bearer';
  };
}

export type LoginResult = AuthData | { mfaRequired: true };

export interface VerificationAttachment {
  id: string;
  documentType: DocumentType;
  documentOriginalName: string;
  documentMimeType: string;
  documentSizeBytes: number;
}

export interface VerificationRequest {
  id: string;
  userId: string;
  status: VerificationRequestStatus;
  documentType: DocumentType;
  documentNumber?: string | null;
  documentUrl: string;
  documentOriginalName?: string | null;
  documentMimeType?: string | null;
  documentSizeBytes?: number | null;
  attachments?: VerificationAttachment[];
  companyName?: string | null;
  submittedNote?: string | null;
  reviewNote?: string | null;
  reviewerId?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
  updatedAt?: string;
  user?: Pick<User, 'id' | 'name' | 'email' | 'verificationStatus' | 'status'> | null;
  reviewer?: Pick<User, 'id' | 'name' | 'email'> | null;
}

export interface Notification {
  id: string;
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  referenceType?: string | null;
  referenceId?: string | null;
  readAt?: string | null;
  createdAt: string;
  user?: Pick<User, 'id' | 'name' | 'email' | 'verificationStatus'> | null;
}
