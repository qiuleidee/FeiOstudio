"""
PDF 安全加密与标准数字签名引擎 (F08)
- 支持自生成 X.509 PKCS#12 (.pfx) 证书
- 支持解析外部 .pfx/.p12 证书主体与有效期
- 支持基于 pyHanko 的标准 PKCS#7 / PAdES 数字签名
- 支持基于 PyMuPDF 的 AES-256 密码与精细权限保护
"""
from __future__ import annotations

import datetime as dt
import os
import tempfile
from pathlib import Path

import fitz
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives.serialization import pkcs12
from cryptography.x509.oid import NameOID
from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
from pyhanko.sign import fields, signers

from app.modules.seal.models import EncryptionConfig, SignatureConfig


def generate_self_signed_pfx(
    output_pfx_path: str | Path,
    common_name: str = "Seal Studio 电子签章",
    organization: str = "本地签章中心",
    password: str = "123456",
    valid_days: int = 3650,
) -> dict:
    """使用 cryptography 生成标准 X.509 RSA-2048 自签名 PKCS#12 (.pfx) 证书。"""
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    subject = issuer = x509.Name(
        [
            x509.NameAttribute(NameOID.COUNTRY_NAME, "CN"),
            x509.NameAttribute(NameOID.ORGANIZATION_NAME, organization or "Local Org"),
            x509.NameAttribute(NameOID.COMMON_NAME, common_name or "Seal Studio"),
        ]
    )
    now = dt.datetime.now(dt.timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(issuer)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - dt.timedelta(minutes=5))
        .not_valid_after(now + dt.timedelta(days=valid_days))
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .add_extension(
            x509.KeyUsage(
                digital_signature=True,
                content_commitment=True,
                key_encipherment=False,
                data_encipherment=False,
                key_agreement=False,
                key_cert_sign=False,
                crl_sign=False,
                encipher_only=False,
                decipher_only=False,
            ),
            critical=True,
        )
        .sign(key, hashes.SHA256())
    )

    enc = (
        serialization.BestAvailableEncryption(password.encode("utf-8"))
        if password
        else serialization.NoEncryption()
    )
    pfx_bytes = pkcs12.serialize_key_and_certificates(
        name=common_name.encode("utf-8"),
        key=key,
        cert=cert,
        cas=None,
        encryption_algorithm=enc,
    )
    out = Path(output_pfx_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(pfx_bytes)
    return inspect_pfx_certificate(str(out), password)


def inspect_pfx_certificate(pfx_path: str, password: str = "") -> dict:
    """解析并校验 .pfx/.p12 证书信息，返回签名人、颁发者、有效期。"""
    if not os.path.isfile(pfx_path):
        raise FileNotFoundError(f"证书文件不存在：{pfx_path}")
    data = Path(pfx_path).read_bytes()
    pwd_bytes = password.encode("utf-8") if password else None
    try:
        _, cert, _ = pkcs12.load_key_and_certificates(data, pwd_bytes)
    except Exception as exc:
        raise ValueError(f"证书加载失败，请检查证书文件与密码是否正确：{exc}") from exc

    if cert is None:
        raise ValueError("证书文件中未找到有效的 X.509 证书。")

    def _get_attr(name: x509.Name, oid) -> str:
        attrs = name.get_attributes_for_oid(oid)
        return str(attrs[0].value) if attrs else ""

    return {
        "pfx_path": pfx_path,
        "common_name": _get_attr(cert.subject, NameOID.COMMON_NAME),
        "organization": _get_attr(cert.subject, NameOID.ORGANIZATION_NAME),
        "issuer": _get_attr(cert.issuer, NameOID.COMMON_NAME),
        "not_before": cert.not_valid_before_utc.strftime("%Y-%m-%d %H:%M:%S"),
        "not_after": cert.not_valid_after_utc.strftime("%Y-%m-%d %H:%M:%S"),
        "serial_number": hex(cert.serial_number),
    }


def sign_pdf_file(
    input_pdf_path: str,
    output_pdf_path: str,
    sig_config: SignatureConfig,
    certs_dir: Path,
) -> None:
    """
    使用 pyHanko 对 PDF 添加标准 PKCS#7 / PAdES 数字签名。
    支持自生成证书签名与外部 .pfx 证书签名。
    """
    if sig_config.mode == "none":
        return

    if sig_config.mode == "self_signed":
        pfx_path = certs_dir / "self_signed_default.pfx"
        pwd = sig_config.pfx_password or "sealstudio"
        generate_self_signed_pfx(
            pfx_path,
            common_name=sig_config.signer_name or "Seal Studio 电子签章",
            organization=sig_config.organization or "本地签章中心",
            password=pwd,
        )
        active_pfx = str(pfx_path)
        active_pwd = pwd.encode("utf-8")
    else:
        if not sig_config.pfx_path or not os.path.isfile(sig_config.pfx_path):
            raise FileNotFoundError("自定义数字签名证书文件不存在，请重新选择 .pfx 证书。")
        active_pfx = sig_config.pfx_path
        active_pwd = sig_config.pfx_password.encode("utf-8") if sig_config.pfx_password else None

    signer = signers.SimpleSigner.load_pkcs12(pfx_file=active_pfx, passphrase=active_pwd)
    if signer is None:
        raise ValueError("无法初始化证书签名器，请检查证书及密码。")

    same_file = os.path.abspath(input_pdf_path) == os.path.abspath(output_pdf_path)
    tmp_out = output_pdf_path
    if same_file:
        fd, tmp_out = tempfile.mkstemp(suffix=".pdf", dir=os.path.dirname(os.path.abspath(output_pdf_path)))
        os.close(fd)

    try:
        with open(input_pdf_path, "rb") as inf:
            writer = IncrementalPdfFileWriter(inf, strict=False)
            sig_field_name = f"SealStudioSig_{int(dt.datetime.now().timestamp())}"
            fields.append_signature_field(
                writer,
                sig_field_spec=fields.SigFieldSpec(sig_field_name=sig_field_name),
            )
            meta = signers.PdfSignatureMetadata(
                field_name=sig_field_name,
                reason=sig_config.reason or "电子签章确认",
                location=sig_config.location or "本地客户端",
            )
            with open(tmp_out, "wb") as outf:
                signers.sign_pdf(writer, signature_meta=meta, signer=signer, output=outf)
        if same_file:
            os.replace(tmp_out, output_pdf_path)
    except Exception:
        if same_file and os.path.exists(tmp_out):
            os.unlink(tmp_out)
        raise


def encrypt_pdf_file(
    input_pdf_path: str,
    output_pdf_path: str,
    enc_config: EncryptionConfig,
) -> None:
    """使用 PyMuPDF 对 PDF 执行 AES-256 密码与权限加密。"""
    if not enc_config.enabled:
        return
    if not enc_config.user_password and not enc_config.owner_password:
        raise ValueError("启用 PDF 加密时，请至少设置打开密码或所有者权限密码。")

    perms = int(fitz.PDF_PERM_ACCESSIBILITY)
    if enc_config.allow_print:
        perms |= int(fitz.PDF_PERM_PRINT)
    if enc_config.allow_copy:
        perms |= int(fitz.PDF_PERM_COPY)
    if enc_config.allow_modify:
        perms |= int(fitz.PDF_PERM_MODIFY | fitz.PDF_PERM_ANNOTATE)

    owner_pwd = enc_config.owner_password or enc_config.user_password
    user_pwd = enc_config.user_password or ""

    same_file = os.path.abspath(input_pdf_path) == os.path.abspath(output_pdf_path)
    tmp_out = output_pdf_path
    if same_file:
        fd, tmp_out = tempfile.mkstemp(suffix=".pdf", dir=os.path.dirname(os.path.abspath(output_pdf_path)))
        os.close(fd)

    doc = fitz.open(input_pdf_path)
    try:
        doc.save(
            tmp_out,
            encryption=fitz.PDF_ENCRYPT_AES_256,
            user_pw=user_pwd,
            owner_pw=owner_pwd,
            permissions=perms,
            deflate=True,
        )
    finally:
        doc.close()

    if same_file:
        os.replace(tmp_out, output_pdf_path)
