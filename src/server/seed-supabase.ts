import crypto from 'node:crypto';
import {
  fetchAllRows,
  getCalendarAcademicSession,
  getSupabase,
  isSupabaseConfigured,
  SupabaseQueryError,
} from './supabase.ts';
import {
  buildDefaultStudentPassword,
  pickUniqueStudentUsername,
} from '../lib/studentCredentials.ts';

function hashStudentPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

// Authoritative KGN Academy student master roster (212 students across Nursery through Class 5)
const RAW_ROSTER_TUPLES: Array<[string, string, string, string, string]> = [
  ['AALIYA KHATUN', '119', 'LKG', 'NAJRUDDIN ANSARI', '7070583280'],
  ['AALIYA PRAWEEN', '73', 'LKG', 'TAJUDDIN ANSARI', '7488794688'],
  ['AARIF RAZA', '114', 'UKG', 'EADU ANSARI', '7667786799'],
  ['AASIYA PRAWEEN', '154', 'Nursery', 'SARAFUL ANSARI', ''],
  ['ABDUL BASIT RAZA', '2', 'LKG', 'MD WASIM AKRAM', '6203033902'],
  ['ABHINANDAN KUMAR', '134', 'Nursery', 'LALAN RAM', '7462855826'],
  ['ABULESH ANSARI', '65', 'LKG', 'KAUSAR ANSARI', '7703804323'],
  ['AFIFA PRAWEEN', '169', 'Nursery', 'SADRE ALAM', '6205407600'],
  ['AFREEN KHATUN', '72', 'LKG', 'NAWAB ANSARI', '9955486730'],
  ['AFREEN PRAWEEN', '189', 'UKG', 'RAEES KOUSAR', '6207439836'],
  ['AFROJ ALAM', '146', 'Nursery', 'EADU AMSARI', '7667786799'],
  ['AFROZ ANSARI', '106', 'Class 1', 'SADRE ALAM ANSARI', '9195698191'],
  ['AHMAD RAZA', '5', 'Class 2', 'OSTAJ ANSARI', ''],
  ['AJMERI KHATOON', '35', 'Class 4', 'KUTBUDDIN ANSARI', '9341724718'],
  ['AKASH BHUIYA', '179', 'LKG', 'DHARMENDRA BHUIYA', '7645076724'],
  ['ALFAJ ALAM', '30', 'Class 2', 'SAIMUL ANSARI', '9942521149'],
  ['ALFIYA NAAZ', '78', 'LKG', 'MD SAIF RAZA', '7717744501'],
  ['ALI RAZA', '206', 'Nursery', 'TAKIM ANSARI', '9835618275'],
  ['ALSHIFA KHATUN', '17', 'Class 5', 'MOKARRAM ANSARI', '7070368013'],
  ['ALTAF ANSARI', '193', 'Nursery', 'MUHAB ANSARI', '7004206894'],
  ['ALTAMSH ANSARI', '6', 'LKG', 'MASROOF ANSARI', '6360712351'],
  ['AMAN RAZA', '217', 'Nursery', 'DILKASH ANSARI', '7488064248'],
  ['AMAN RAZA', '74', 'LKG', 'NASIM ANSARI', '9608117840'],
  ['AMBIYA KAHTUN', '201', 'LKG', 'JAMIL AKHTAR', '77100802040'],
  ['AMRIN KHATUN', '214', 'Class 3', 'HABIB ANSARI', '8409869926'],
  ['ANIS ANSARI', '21', 'Class 5', 'LATE JAMRUDIN ANSARI', '9693580421'],
  ['ANISHA KHATUN', '180', 'LKG', 'TABREJ ANSARI', '9970179625'],
  ['APHSARA KHATUN', '209', 'Nursery', 'HASMULLA ANSARI', '7061451342'],
  ['AQIB ANSARI', '196', 'Nursery', 'MAHTAB ALAM', '7061746175'],
  ['ARSHAD RAZA', '129', 'Nursery', 'MATLUB ANSARI', '6207021462'],
  ['ASHAD ANSARI', '213', 'Nursery', 'KALIMULLAH ANSARI', '9835311506'],
  ['ASHRIN KHATUN', '190', 'UKG', 'RAEES KAUSAR', '6207439836'],
  ['ASIF ANSARI', '12', 'Class 4', 'SAIMUL ANSARI', '7765927820'],
  ['ASIYA PRAWEEN', '128', 'Nursery', 'MAHTAB ANSARI', '9523987918'],
  ['ASMA KHATUN', '54', 'UKG', 'IMAMUL ANSARI', '9931624740'],
  ['ASMAD ANSARI', '108', 'Class 1', 'IMAMUL ANSARI', ''],
  ['ASMINA KHATUN', '157', 'Class 1', 'IMTEYAZ ANSARI', '9123242802'],
  ['ATIF RAZA', '141', 'Nursery', 'SABIR ANSARI', '7701856858'],
  ['AYAN RAZA', '46', 'UKG', 'MUMTAJ ANSARI', '9794810277'],
  ['BELAL ANSARI', '133', 'Nursery', 'ASIR MOHAMMAD ANSARI', '7676898086'],
  ['CHAND RAZA', 'TEMP-1', 'Class 1', '', ''],
  ['DANIS RAZA', '145', 'Nursery', 'NEJABUL ANSARI', '9430788010'],
  ['DILSHAD ANSARI', '160', 'Class 2', 'ASHIK ANSARI', '8871621875'],
  ['DILSHAN RAZA', '10', 'Class 3', 'SHABBIR ANSARI', '6201742512'],
  ['DURGA KUMARI', '204', 'UKG', 'JAWAHIR BHUIYA', '7643986580'],
  ['EHSAN ASNARI', '107', 'Class 1', 'SHAMIM ANSARI', '9755159150'],
  ['ESRAT NAJ', '38', 'LKG', 'RAJAB ALI', '7012852137'],
  ['FAKHRE ALAM', '52', 'UKG', 'MOBIN ANSARI', '7488816822'],
  ['FARHAN AKHATAR', '120', 'LKG', 'MUNASIR ANSARI', '9818725308'],
  ['FARHAN ANSARI', '69', 'LKG', 'RIZWAN ANSARI', '8340349266'],
  ['FARHAN ASARI', '207', 'Nursery', 'SHAMIM AMSARI', '6392666076'],
  ['FARJANA KHATUN', '182', 'LKG', 'MASUK ANSARI', '7488227940'],
  ['GAFRAN ANSARI', '184', 'LKG', 'INTIJAR ANSARI', '7761062422'],
  ['GOUSHIYA KHATUN', '20', 'Class 5', 'Nawab Ansari', '9955486730'],
  ['GOUSHIYA NOORI', '82', 'Nursery', 'SARFUL ANSARI', ''],
  ['GOUSHUYA KAHTUN', '153', 'UKG', 'SARAFAT ANSARI', '7004978518'],
  ['GULAM GAUS', '58', 'UKG', 'GOLDEN ANSARI', ''],
  ['GULNAZ KHATUN', '90', 'LKG', 'GOLDEN ANSARI', ''],
  ['HALIMA KHATUN', '101', 'Class 1', 'MUMTAJ ANSARI', '9334703208'],
  ['HALIMA KHATUN', '83', 'LKG', 'SAMSER ANSARI', '7070372857'],
  ['HAMJALA RAZA', '68', 'LKG', 'MD SAFIK ANSARI', '7061239012'],
  ['HASIM RAZA ANSARI', '51', 'UKG', 'MD MONIF ANSARI', '9305621691'],
  ['HASNAT RAZA', '166', 'Nursery', 'NURSHID ANSARI', ''],
  ['HINA ANJUM', '57', 'UKG', 'SAIDUL ANSARI', ''],
  ['HINA PRAWEN', '91', 'Nursery', 'TARIF HUSSAIN', '7411404655'],
  ['IMROZ ANSARI', '97', 'Class 2', 'AKLIM ANSARI', ''],
  ['INTAF ANSARI', '96', 'UKG', 'MUHAB ANSARI', '7004206894'],
  ['IQBAL ANSARI', '40', 'Class 1', 'MAJID ANSARI', '9931623740'],
  ['IRFAN ANSARI', '170', 'Nursery', 'MOJAHID ANSARI', '7104675347'],
  ['IRSHAD ANSARI', '178', 'LKG', 'ASIK ANSARI', '8871621875'],
  ['IRSHAD ANSARI', '7', 'Class 4', 'BADRUDDIN ANSARI', '9348410346'],
  ['ISRAR ANSARI', 'TEMP-2', 'Class 1', '', ''],
  ['JAINAB PRAWEEN', '86', 'LKG', 'RAJIULLAH ANSARI', '9693071155'],
  ['JASMIN KHATUN', '39', 'UKG', 'TAJMUDDIN ANSARI', '7488794688'],
  ['JINNAT PRAWEEN', '13', 'UKG', 'MD FAIZ ANSARI', '9905326529'],
  ['JUNAID RAZA', '165', 'Nursery', 'GUMBAD ANSARI', ''],
  ['KAASIR ANSARI', '152', 'Nursery', 'FAIJULLAH ANSARI', '9346532613'],
  ['KASHID RAZA', '124', 'Nursery', 'MAKSUD ANSARI', '6299102351'],
  ['KASHIF RAZA', '88', 'LKG', 'MD MONIF NASARI', '9302156691'],
  ['KASHIF RAZA', '33', 'Class 1', 'SADDAM ANSARI', '6204378751'],
  ['KHADIJA KHATUN', '49', 'UKG', 'ISMAIL ANSARI', '7739112854'],
  ['KHAIRUN KHATUN', '31', 'LKG', 'ISMIAL ANSARI', '7739112854'],
  ['KHUSNUMA KHATUN', '102', 'Class 1', 'MUSTAK ANSARI', '6200350780'],
  ['LADLE HASAN', '195', 'Nursery', 'SAIDULLAH ANSARI', '8235417394'],
  ['LADLE HASAN', '63', 'Class 1', 'MANSUR ANSARI', '9629819252'],
  ['LALO KHATUN', '27', 'Class 2', 'HASIB ANSARI', '8340676895'],
  ['MAHENOOR', '1', 'LKG', 'SADRE ALAM', '9304939670'],
  ['MAHINOOR', '80', 'LKG', 'SAIMUL ANSARI', ''],
  ['MAHMUD RAZA', '131', 'UKG', 'JAHID ANSARI', '9523371905'],
  ['MD ADNAN ALAM', '202', 'Nursery', 'SAIMUL ANSARI', ''],
  ['MD ALI RAZA', '215', 'Nursery', 'AMANAT ANSARI', '6205778628'],
  ['MD ALISHAN', '3', 'LKG', 'HAIDAR ANSARI', ''],
  ['MD FAIZAN RAZA', '167', 'Nursery', 'MASUK ANSARI', '7488227940'],
  ['MD GULAM MUSTAFA', '84', 'LKG', 'IJRAIL ANSARI', '9241185892'],
  ['MD HASSAN RAZA', '174', 'Nursery', 'MD RIZWAN ANSARI', '7340349266'],
  ['MD NABUAT ANSARI', '53', 'UKG', 'JAMIL AKHTAR ANSARI', '7700802040'],
  ['MD SHAHID RAZA', '62', 'LKG', 'MAJHAR HUSSAIN', '9109432513'],
  ['MD SIBTAIN RAZA', '212', 'UKG', 'MD SAUD ALAM', '7903557781'],
  ['MD TAHSIN RAZA', '99', 'LKG', 'MD SALAMAT ANSARI', '683317783'],
  ['MOHAMMAD ALI', '218', 'Nursery', 'ASLAM ANSARI', '6899435140'],
  ['MOHAMMAD ALI', '9', 'Class 2', 'SHABE ALAM ANSARI', ''],
  ['MOHAMMAD RAZA', '70', 'LKG', 'IMRAN ANSARI', '6204480470'],
  ['MOHAMMED HUSSAIN', '158', 'Class 2', 'MUSLIM ANSARI', '9508560031'],
  ['MUNNI KHATUN', '37', 'Class 1', 'FIROZ ANSARI', '9229319922'],
  ['MUSKAN ANSARI', '98', 'Class 1', 'WARISH ANSARI', '6207078617'],
  ['MUSKAN KHATUN', '198', 'Nursery', 'MUSTAK ANSARI', '6200350780'],
  ['NAGMA KHATUN', '11', 'Class 4', 'ATIM ANSARI', '8252667481'],
  ['NAJIYA KHATUN', '191', 'LKG', 'SABIR ANSARI', ''],
  ['NARGISH KHATUN', '205', 'Class 3', 'ABDUL ANSARI', '7765094011'],
  ['NASIHA PRAWEEN', '85', 'LKG', 'IJRAIL ANSARI', '9241185892'],
  ['NAUSHAD ANSARI', '138', 'Nursery', 'SHABIR ANSARI', '8210552159'],
  ['NAVINA PRAWEEN', '140', 'Nursery', 'NAUSHAD ANSARI', '7627604256'],
  ['NAWAJISH ANSARI', '103', 'Class 1', 'SABIR ANSARI', '8210552159'],
  ['NAWAZ RAZA', '136', 'Nursery', 'MD SAMFARZ ANSARI', '7061463359'],
  ['NAZIA KHATUN', '112', 'UKG', 'SHABBIR ANSARI', '8210552159'],
  ['NEHA NAAZ', '150', 'Nursery', 'MD MURSHID ANSARI', '9102295072'],
  ['NEHA NISHA', '14', 'Class 4', 'MOBIN ANSARI', '7488816822'],
  ['NEJAT ANSARI', '71', 'LKG', 'FAIZAN ANSARI', '6204670489'],
  ['NISRAT KHATUN', '66', 'LKG', 'AIBUL ANSARI', '9065777923'],
  ['NOOR APSHA', '89', 'LKG', 'TOUFIQUE ANSARI', ''],
  ['NOOR MOHAMMAD ANSARI', '151', 'Nursery', 'MD MURSHID ANSARI', '9102295072'],
  ['NOOR SABBA', '81', 'LKG', 'MD SHABE ALAM', '6360709997'],
  ['NOORI FATMA', '100', 'Class 1', 'MANSUR ANSARI', '9629819252'],
  ['NUJHAT FATMA', '42', 'UKG', 'AHSAN ANSARI', '6301413860'],
  ['NUMAN RAZA', '48', 'UKG', 'SAMIULLAH ANSARI', ''],
  ['NURAISHA KAHTUN', '32', 'Class 1', 'MAJBUL ANSARI', '7667368678'],
  ['NURE ALAM', '92', 'Nursery', 'TARIF HUSSAIN', '7411404655'],
  ['NURE ALI ANSARI', '216', 'Nursery', 'AMANAT ANSARI', '6205775628'],
  ['NURI SABA', '183', 'LKG', 'KHUSHBUDIN ANSARI', ''],
  ['NUSRAT KHATUN', '104', 'Class 1', 'SAIDUL ANSARI', '8292062285'],
  ['OMAIRA KHATUN', '93', 'Nursery', 'FAIZAN ANSARI', ''],
  ['PYARE ALI', '192', 'Nursery', 'MANSUR ANSARI', ''],
  ['QAMAR RAZA', '87', 'LKG', 'ALTAF ANSARI', ''],
  ['RABIYA KHATUN', '59', 'UKG', 'NAJRUDDIN ANSARI', '7070583280'],
  ['RAJIYA KHATUN', '23', 'Class 2', 'NAJRUDDIN ANSARI', '7070583280'],
  ['RAZIYA KHATUN', '116', 'UKG', 'JAMRUDDDIN ANSARI', '9693580421'],
  ['REHANA KHATUN', '186', 'UKG', 'MASUK ANSARI', '7488227940'],
  ['RESHMA KHATUN', '61', 'Class 3', 'MAJHAR HUSSAIN', '919732513'],
  ['RIFAT KHATUN', '142', 'Nursery', 'OSTAJ ANSARI', ''],
  ['RIFAT PRAWEEN', '200', 'Nursery', 'SARWAR ANSARI', '6206817986'],
  ['RIHAN RAZA', '139', 'Nursery', 'MD NAUSHAD ANSARI', ''],
  ['RIZWI FATMA', '24', 'Class 3', 'TABREJ ANSARI', '6202939468'],
  ['ROHIT BHUIYA', '163', 'LKG', 'PARMESH BHUIYA', '7294973060'],
  ['ROKSAR KHATUN', '126', 'Class 1', 'EIDU ANSARI', '7667786799'],
  ['ROSHAN PRAWEEN', '110', 'Nursery', 'KHURSHID ANSARI', '7761050020'],
  ['ROUSHANI KHATUN', '36', 'Class 3', 'MUNIR ANSARI', '8305690740'],
  ['RUHANI KHATUN', '211', 'Nursery', 'SHAHID ANSARI', '8340625573'],
  ['RUKAIYA PRAWEEN', '123', 'LKG', 'SARWAR ANSARI', '6206817986'],
  ['RUKSAR KHATUN', '172', 'Nursery', 'MOJASSAM ANSARI', '7257838446'],
  ['RUKSAR KHATUN', '55', 'UKG', 'JAMIL AKHTAR', '7700802040'],
  ['RUPESH KUMAR THAKUR', '8', 'Class 4', 'KRISHNA THAKUR', '6299133704'],
  ['SABANA KHATUN', '111', 'UKG', 'AYUB ANSARI', '6207699349'],
  ['SABANA KHATUN', '199', 'Nursery', 'NOOR MOHAMMAD ANSARI', '6383185532'],
  ['SABBU KHATUN', '76', 'LKG', 'JAHID ANSARI', '8103566249'],
  ['SABBU NOORI', 'TEMP-3', 'LKG', 'NAJRUDDIN ANSARI', ''],
  ['SABEHA BANO', '203', 'UKG', 'SHAMIM ANSARI', '9693655075'],
  ['SABIHA KHATUN', '173', 'Nursery', 'MD EJAJ ANSARI', '8800974675'],
  ['SABINA KHATUN', '122', 'Nursery', 'FAIJULLAH ANSARI', '9346532613'],
  ['SABNAM KHATUN', '19', 'Class 5', 'NURUL HAQUE ANSARI', '6202621680'],
  ['SADAF NOORI', '18', 'Class 5', 'NURULHAQUE ANARI', '6202311706'],
  ['SAGUFTA PRAWEEN', '197', 'LKG', 'SAMSUL ANSARI', '7759989899'],
  ['SAHANA KHATUN', '127', 'Nursery', 'SHAMIM ANSARI', '9693655070'],
  ['SAHIL ANSARI', '56', 'UKG', 'HAIDAR ANSARI', ''],
  ['SAHJAD RAZA', '109', 'Nursery', 'SADAKAT ANSARI', '9905425400'],
  ['SAIBA KHATUN', '67', 'Class 1', 'SHAUKAT ANSARI', '9352863589'],
  ['SAIF ALI', '130', 'Nursery', 'SAFIK ANSARI', '9229050576'],
  ['SAIRA BANO', '60', 'UKG', 'SHAMIM ANSARI', '9693655074'],
  ['SAJAN BANO', '45', 'Class 1', 'MANSUR ANSARI', '8973113211'],
  ['SAJID RAZA', '149', 'Nursery', 'SARWAR ANSARI', '6206817986'],
  ['SAJINA PRAWEEN', '137', 'Nursery', 'SAFRARAJ ANSARI', '7061463359'],
  ['SAJIYA KHATUN', '95', 'Class 2', 'SAMSHER ANSARI', '6207398419'],
  ['SAKIB RAZA', '15', 'Class 5', 'SAMIR AMSARI', '8252206511'],
  ['SAKIB RAZA', '41', 'LKG', 'GUFRAN ANSARI', ''],
  ['SAKID ANSARI', '47', 'UKG', 'IBRUL ANSARI', '6371905157'],
  ['SAKINA KHATUN', '187', 'UKG', 'OSTAJ ANSARI', ''],
  ['SAKLAIN RAZA', '50', 'UKG', 'HABIBI ANSARI', '8340676895'],
  ['SAMINA KHATUN', '125', 'Nursery', 'NAJRUDDIN ANSARI', '7070583280'],
  ['SANA PRAWEEEN', '16', 'LKG', 'MD SAMEER ANSARI', '8639629662'],
  ['SANA PRAWEEN', '115', 'UKG', 'AKLIM ANSARI', '9717768831'],
  ['SANE RAZA ANSARI', '121', 'UKG', 'KARMAT ANSARI', '7250648401'],
  ['SANU ANSARI', '159', 'Class 2', 'SAMSHER ANSARI', '7070372857'],
  ['SARIYAM KHATOON', '194', 'UKG', '', ''],
  ['SARWARE ALAM', '176', 'Nursery', 'ASHIB ANSARI', '9523708164'],
  ['SAYDA KHATUN', '25', 'Class 3', 'LAL MOHAMMAD ANSARI', '9608795462'],
  ['SAYYAD SHAH ANSARI', '34', 'LKG', 'TAJ MOHAMMAD ANSARI', '6299450286'],
  ['SHAAAD RAZA', '147', 'Nursery', 'JISHAN ANSARI', '6207031037'],
  ['SHABNAM KHATUN', '188', 'UKG', 'ASHIK ANSARI', '8871621875'],
  ['SHAHBAN ANSARI', '148', 'Nursery', 'AJMER ANSARI', '6203744467'],
  ['SHAHNWAZ', '143', 'Nursery', 'MD SAJJAD ANSARI', '9304746156'],
  ['SHAMMA KHATOON', '43', 'UKG', 'MD IMRAN ANSRI', '6204480470'],
  ['SHIFA FATMA', '105', 'Class 1', 'MUSLIM ANSARI', '6207974996'],
  ['SHIVAM RAVI', '185', 'UKG', 'RAJESH KUMAR', '7367844075'],
  ['SOGRA KHATUN', '44', 'UKG', 'SHAHID RAZA', '8102389775'],
  ['SUHANI PRAWEEN', '210', 'UKG', 'SHAHID ANSARI', '8340625573'],
  ['SUNAINA KHATUN', '77', 'LKG', 'TAJMUDDIN ANSARI', '7488794688'],
  ['TABANA KHATUN', '64', 'UKG', 'NOOR MUHAMMAD ANSARI', ''],
  ['TABIS ANSARI', '28', 'Class 3', 'NUR MOHAMMAD ANSARI', '6383185532'],
  ['TAMEER RAZA', '144', 'Nursery', 'MUSTAK ANSARI', '6200350780'],
  ['TAMIM ANSARI', '177', 'Class 1', 'TOUFIQUE ANSARI', '9835357949'],
  ['TANBEER ANSARI', '155', 'Class 1', 'TABREJ ANSARI', '9970179625'],
  ['TAUSIF ANSARI', '113', 'UKG', 'MD ISRAT ANSARI', '6207699349'],
  ['TAYYAB ANSARI', '156', 'Class 1', 'MUSLIM ANSARI', '9508560031'],
  ['TBREJ ALAM', '208', 'Class 2', 'MOHIUDDIN ANSARI', '9334372724'],
  ['TOHFA NOORI', '75', 'LKG', 'JAHID ANSARI', '8103566249'],
  ['TOUSIN RAZA', '175', 'Nursery', 'TOUFIQ ANSARI', '9835357949'],
  ['TRANNUM KHATUN', '168', 'Nursery', 'IQBAL ANSARI', '9934592903'],
  ['TRANNUM KHATUN', '164', 'Nursery', 'NAJIR ANSARI', '7856853328'],
  ['UMAIR RAZA', '181', 'LKG', 'AURANGJEB ANSARI', ''],
  ['UMULKHAIRA FATMA', '79', 'LKG', 'SHABE ALAM', ''],
  ['WARIS RAZA', '132', 'UKG', 'ALIM ANSARI', '6207329653'],
  ['WASHIF RAZA', '4', 'LKG', 'SHAMIMA ANSARI', '9142772311'],
  ['ZISHAN RAZA', '118', 'LKG', 'SHAMSHER ALAM', '6207398419'],
];

function toSafeUsername(admissionNumber: string): string {
  const cleaned = admissionNumber.toLowerCase().replace(/[^a-z0-9]/g, '');
  return `kgn${cleaned}`;
}

let seedCompleted = false;
let seedInFlight: Promise<void> | null = null;

export async function ensureSupabaseSeeded(): Promise<void> {
  if (!isSupabaseConfigured()) return;
  if (seedCompleted) return;
  if (seedInFlight) return seedInFlight;

  seedInFlight = runSeed().finally(() => {
    seedInFlight = null;
  });
  return seedInFlight;
}

async function runSeed(): Promise<void> {
  const sb = getSupabase();

  // Check if roles table exists & fast-path check if seeding and v3/v4/v5 credentials migrations already completed
  const { data: settingsRows, error: settingErr } = await sb
    .from('school_settings')
    .select('key, value')
    .in('key', [
      'students_roster_seeded_v2',
      'students_credentials_v3',
      'students_credentials_v4',
      'students_credentials_v5',
      'students_credentials_v6',
    ]);

  if (settingErr) {
    throw new SupabaseQueryError(settingErr.message, settingErr.code);
  }

  const settingsMap = new Map((settingsRows ?? []).map((r) => [String(r.key), String(r.value)]));
  const v2Seeded = settingsMap.get('students_roster_seeded_v2') === '1';
  const v3Creds = settingsMap.get('students_credentials_v3') === '1';
  const v4Creds = settingsMap.get('students_credentials_v4') === '1';
  const v5Creds = settingsMap.get('students_credentials_v5') === '1';
  const v6Creds = settingsMap.get('students_credentials_v6') === '1';

  if (v2Seeded && v3Creds && v4Creds && v5Creds && v6Creds) {
    seedCompleted = true;
    return;
  }

  if (v2Seeded && !v3Creds) {
    await migrateExistingStudentCredentials(sb);
  }
  if (v2Seeded && !v4Creds) {
    await migrateDuplicateNameOnlyUsernamesV4(sb);
  }
  if (v2Seeded && !v5Creds) {
    await migrateStudentUsernamesLowerV5(sb);
  }
  if (v2Seeded && !v6Creds) {
    await ensureAllPreUploadedStudentsV6(sb);
  }
  if (v2Seeded) {
    seedCompleted = true;
    return;
  }

  // 1. Roles
  await sb.from('roles').upsert(
    [
      { code: 'SUPER_ADMIN', name: 'Super Admin', description: 'Complete administrative control over BERMA.' },
      { code: 'TEACHER', name: 'Teacher', description: 'Access to assigned classes, subjects, and marks entry.' },
      { code: 'STUDENT', name: 'Student', description: 'Access to personal profile and published examination results.' },
    ],
    { onConflict: 'code', ignoreDuplicates: true }
  );

  // 2. Grading Scales
  const { count: gradeCount } = await sb
    .from('grading_scales')
    .select('*', { count: 'exact', head: true });
  if ((gradeCount ?? 0) === 0) {
    await sb.from('grading_scales').insert([
      { grade: 'A+', min_percentage: 90, max_percentage: 100, remark: 'Outstanding', is_passing: 1, sort_order: 1 },
      { grade: 'A', min_percentage: 80, max_percentage: 89.99, remark: 'Excellent', is_passing: 1, sort_order: 2 },
      { grade: 'B+', min_percentage: 70, max_percentage: 79.99, remark: 'Very Good', is_passing: 1, sort_order: 3 },
      { grade: 'B', min_percentage: 60, max_percentage: 69.99, remark: 'Good', is_passing: 1, sort_order: 4 },
      { grade: 'C+', min_percentage: 50, max_percentage: 59.99, remark: 'Above Average', is_passing: 1, sort_order: 5 },
      { grade: 'C', min_percentage: 40, max_percentage: 49.99, remark: 'Satisfactory', is_passing: 1, sort_order: 6 },
      { grade: 'D', min_percentage: 33, max_percentage: 39.99, remark: 'Pass', is_passing: 1, sort_order: 7 },
      { grade: 'F', min_percentage: 0, max_percentage: 32.99, remark: 'Needs Improvement', is_passing: 0, sort_order: 8 },
    ]);
  }

  // 3. School Settings
  await sb.from('school_settings').upsert(
    [
      { key: 'school_name', value: 'BERMA' },
      { key: 'school_subtitle', value: 'KGN Academy · Education: Faith & Excellence' },
      { key: 'school_address', value: 'Raza Nagar, Berma, Babhandih, Palamu, Jharkhand, 822110' },
      { key: 'school_phone', value: '' },
      { key: 'school_email', value: '' },
      { key: 'ranking_policy', value: 'COMPETITION' },
      { key: 'principal_title', value: 'Principal' },
      { key: 'school_logo_filename', value: '' },
      { key: 'school_logo_mime', value: '' },
      { key: 'auto_advance_session', value: '1' },
    ],
    { onConflict: 'key', ignoreDuplicates: true }
  );

  // 4. Classes (Nursery through Class 10)
  const { count: classCount } = await sb
    .from('classes')
    .select('*', { count: 'exact', head: true });
  if ((classCount ?? 0) === 0) {
    const defaultClasses: Array<[string, number]> = [
      ['Nursery', 1],
      ['LKG', 2],
      ['UKG', 3],
      ['Class 1', 4],
      ['Class 2', 5],
      ['Class 3', 6],
      ['Class 4', 7],
      ['Class 5', 8],
      ['Class 6', 9],
      ['Class 7', 10],
      ['Class 8', 11],
      ['Class 9', 12],
      ['Class 10', 13],
    ];
    await sb.from('classes').upsert(
      defaultClasses.map(([name, numeric_order]) => ({
        name,
        numeric_order,
        description: '',
        is_active: 1,
      })),
      { onConflict: 'name', ignoreDuplicates: true }
    );
  }

  // 5. Academic Session
  const { count: sessionCount } = await sb
    .from('academic_sessions')
    .select('*', { count: 'exact', head: true });
  if ((sessionCount ?? 0) === 0) {
    const cal = getCalendarAcademicSession();
    await sb.from('academic_sessions').upsert(
      {
        name: cal.name,
        start_date: cal.startDate,
        end_date: cal.endDate,
        is_current: 1,
        is_locked: 0,
      },
      { onConflict: 'name', ignoreDuplicates: true }
    );
  }

  // 6. Subjects
  const { count: subjectCount } = await sb
    .from('subjects')
    .select('*', { count: 'exact', head: true });
  if ((subjectCount ?? 0) === 0) {
    const defaultSubjects: Array<[string, string]> = [
      ['BK', 'Basic Knowledge'],
      ['COMP', 'Computer'],
      ['EVS', 'EVS'],
      ['GK', 'General Knowledge'],
      ['HIN', 'Hindi'],
      ['MATH', 'Math'],
      ['SST', 'Social Science'],
      ['URDU', 'Urdu'],
      ['ENG', 'English'],
      ['ENG-RHY', 'English + Rhymes'],
      ['MATH-TBL', 'Maths Table'],
      ['GK-COMP', 'G.K. + Computer'],
      ['EVS-COMP', 'EVS + Computer'],
      ['HIN-RHY', 'Hindi + Rhymes/Story'],
      ['EVS-GK', 'EVS + G.K.'],
      ['ENG-SPK', 'Spoken English + Grammar'],
    ];
    for (const [code, name] of defaultSubjects) {
      await sb.from('subjects').insert({
        code,
        name,
        default_max_marks: 100,
        default_passing_marks: 33,
        is_optional: 0,
        is_archived: 0,
      });
    }
  }

  // Fetch roles, current session, classes, subjects
  const { data: rolesData } = await sb.from('roles').select('id, code');
  const roleByCode = new Map((rolesData ?? []).map((r) => [String(r.code), Number(r.id)]));
  const teacherRoleId = roleByCode.get('TEACHER');
  const studentRoleId = roleByCode.get('STUDENT');

  const { data: curSessRows } = await sb
    .from('academic_sessions')
    .select('id')
    .order('is_current', { ascending: false })
    .order('id', { ascending: false })
    .limit(1);
  const currentSessionId = curSessRows && curSessRows[0] ? Number(curSessRows[0].id) : null;

  const classRows = await fetchAllRows<{ id: number; name: string }>((from, to) =>
    sb.from('classes').select('id, name').range(from, to)
  );
  const classMap = new Map(classRows.map((c) => [c.name.toLowerCase(), Number(c.id)]));

  const subjectRows = await fetchAllRows<{
    id: number;
    code: string;
    name: string;
    default_max_marks: number;
    default_passing_marks: number;
    is_optional: number;
  }>((from, to) =>
    sb
      .from('subjects')
      .select('id, code, name, default_max_marks, default_passing_marks, is_optional')
      .range(from, to)
  );
  const subjectByCode = new Map(subjectRows.map((s) => [s.code.toUpperCase(), s]));

  // 7. Teachers & 56 Official Teacher Assignments
  const { count: teacherCount } = await sb
    .from('teachers')
    .select('*', { count: 'exact', head: true });
  if ((teacherCount ?? 0) === 0 && teacherRoleId && currentSessionId) {
    const roster: Array<{
      code: string;
      username: string;
      fullName: string;
      allocations: Array<{ subjectCode: string; classes: string[] }>;
    }> = [
      {
        code: 'TCH-001',
        username: 'asrita',
        fullName: 'Asrita',
        allocations: [
          { subjectCode: 'ENG', classes: ['Nursery', 'LKG', 'UKG'] },
          { subjectCode: 'ENG-RHY', classes: ['Nursery', 'LKG', 'UKG'] },
          { subjectCode: 'BK', classes: ['Nursery'] },
        ],
      },
      {
        code: 'TCH-002',
        username: 'chandsekhar',
        fullName: 'Chand Sekhar',
        allocations: [
          { subjectCode: 'MATH', classes: ['Nursery', 'LKG', 'UKG'] },
          { subjectCode: 'MATH-TBL', classes: ['Nursery', 'LKG', 'UKG'] },
          { subjectCode: 'BK', classes: ['LKG'] },
        ],
      },
      {
        code: 'TCH-003',
        username: 'sameed',
        fullName: 'Sameed',
        allocations: [
          { subjectCode: 'HIN', classes: ['Nursery', 'LKG', 'UKG'] },
          { subjectCode: 'GK', classes: ['UKG'] },
          { subjectCode: 'GK-COMP', classes: ['Class 1'] },
          { subjectCode: 'EVS-COMP', classes: ['Class 2', 'Class 3', 'Class 4', 'Class 5'] },
        ],
      },
      {
        code: 'TCH-004',
        username: 'samidansari',
        fullName: 'Samid Ansari',
        allocations: [
          { subjectCode: 'HIN-RHY', classes: ['Nursery', 'LKG', 'UKG'] },
          { subjectCode: 'EVS', classes: ['Class 1'] },
          { subjectCode: 'EVS-GK', classes: ['Class 2', 'Class 3', 'Class 4', 'Class 5'] },
          { subjectCode: 'URDU', classes: ['Class 2', 'Class 3'] },
        ],
      },
      {
        code: 'TCH-005',
        username: 'faizy',
        fullName: 'Faizy',
        allocations: [
          { subjectCode: 'ENG', classes: ['Class 1', 'Class 2', 'Class 3', 'Class 4', 'Class 5'] },
          { subjectCode: 'ENG-SPK', classes: ['Class 1', 'Class 2', 'Class 3', 'Class 4', 'Class 5'] },
          { subjectCode: 'URDU', classes: ['Class 4', 'Class 5'] },
        ],
      },
      {
        code: 'TCH-006',
        username: 'asif',
        fullName: 'Asif',
        allocations: [
          { subjectCode: 'MATH', classes: ['Class 1', 'Class 2', 'Class 3', 'Class 4', 'Class 5'] },
          { subjectCode: 'HIN', classes: ['Class 1', 'Class 2', 'Class 3', 'Class 4', 'Class 5'] },
          { subjectCode: 'URDU', classes: ['Class 1'] },
        ],
      },
    ];

    const classSubjectsBatch: Array<{
      class_id: number;
      subject_id: number;
      max_marks: number;
      passing_marks: number;
      is_optional: number;
    }> = [];

    for (const entry of roster) {
      let { data: uRow } = await sb
        .from('users')
        .select('id')
        .ilike('username', entry.username)
        .maybeSingle();

      if (!uRow) {
        const { data: insertedUser } = await sb
          .from('users')
          .insert({
            username: entry.username,
            full_name: entry.fullName,
            password_hash: 'PENDING_SETUP',
            role_id: teacherRoleId,
            is_active: 1,
            must_change_password: 1,
          })
          .select('id')
          .single();
        uRow = insertedUser;
      }
      if (!uRow) continue;

      let { data: tRow } = await sb
        .from('teachers')
        .select('id')
        .eq('teacher_code', entry.code)
        .maybeSingle();

      if (!tRow) {
        const { data: insertedTeacher } = await sb
          .from('teachers')
          .insert({
            teacher_code: entry.code,
            user_id: Number(uRow.id),
            full_name: entry.fullName,
            qualification: '',
            status: 'ACTIVE',
          })
          .select('id')
          .single();
        tRow = insertedTeacher;
      }
      if (!tRow) continue;

      const taRows: Array<{
        teacher_id: number;
        subject_id: number;
        class_id: number;
        section_id: null;
        academic_session_id: number;
        is_active: number;
      }> = [];

      for (const alloc of entry.allocations) {
        const sub = subjectByCode.get(alloc.subjectCode);
        if (!sub) continue;
        for (const clsName of alloc.classes) {
          const cid = classMap.get(clsName.toLowerCase());
          if (!cid) continue;
          taRows.push({
            teacher_id: Number(tRow.id),
            subject_id: Number(sub.id),
            class_id: cid,
            section_id: null,
            academic_session_id: currentSessionId,
            is_active: 1,
          });
          classSubjectsBatch.push({
            class_id: cid,
            subject_id: Number(sub.id),
            max_marks: Number(sub.default_max_marks),
            passing_marks: Number(sub.default_passing_marks),
            is_optional: Number(sub.is_optional),
          });
        }
      }

      if (taRows.length > 0) {
        await sb.from('teacher_assignments').insert(taRows);
      }
    }

    if (classSubjectsBatch.length > 0) {
      await sb.from('class_subjects').upsert(classSubjectsBatch, {
        onConflict: 'class_id,subject_id',
        ignoreDuplicates: true,
      });
    }
  }

  // 8. Three standard Examinations
  const { count: examCount } = await sb
    .from('examinations')
    .select('*', { count: 'exact', head: true });
  if ((examCount ?? 0) === 0 && currentSessionId) {
    const activeSubjects = await fetchAllRows<{ id: number }>((from, to) =>
      sb.from('subjects').select('id').eq('is_archived', 0).range(from, to)
    );
    const activeSet = new Set(activeSubjects.map((s) => Number(s.id)));
    const classSubjects = (
      await fetchAllRows<{
        class_id: number;
        subject_id: number;
        max_marks: number;
        passing_marks: number;
        is_optional: number;
      }>((from, to) =>
        sb
          .from('class_subjects')
          .select('class_id, subject_id, max_marks, passing_marks, is_optional')
          .range(from, to)
      )
    ).filter((cs) => activeSet.has(Number(cs.subject_id)));

    const defaultExams: Array<['HALF_YEARLY' | 'SECOND_EXAM' | 'ANNUAL', string]> = [
      ['HALF_YEARLY', 'Half-Yearly Examination'],
      ['SECOND_EXAM', 'Second Examination'],
      ['ANNUAL', 'Annual Examination'],
    ];

    for (const [eType, eName] of defaultExams) {
      const { data: insertedExam } = await sb
        .from('examinations')
        .upsert(
          {
            academic_session_id: currentSessionId,
            exam_type: eType,
            name: eName,
            description: '',
            status: 'OPEN',
          },
          { onConflict: 'academic_session_id,exam_type,name', ignoreDuplicates: true }
        )
        .select('id')
        .maybeSingle();
      if (insertedExam && classSubjects.length > 0) {
        await sb.from('examination_subjects').upsert(
          classSubjects.map((cs) => ({
            examination_id: Number(insertedExam.id),
            class_id: cs.class_id,
            subject_id: cs.subject_id,
            max_marks: cs.max_marks,
            passing_marks: cs.passing_marks,
            is_optional: cs.is_optional,
          })),
          { onConflict: 'examination_id,class_id,subject_id', ignoreDuplicates: true }
        );
      }
    }
  }

  // 9. Official 212 Students Roster
  const { count: studentCount } = await sb
    .from('students')
    .select('*', { count: 'exact', head: true });
  if ((studentCount ?? 0) === 0 && studentRoleId && currentSessionId) {
    const existingUsers = await fetchAllRows<{ username: string }>((from, to) =>
      sb.from('users').select('username').range(from, to)
    );
    const takenLower = new Set(
      existingUsers.map((u) => String(u.username || '').trim().toLowerCase()).filter(Boolean)
    );

    const rollByClass = new Map<number, number>();
    let codeSeq = 0;

    const prepared = RAW_ROSTER_TUPLES.map(([fullName, admissionNumber, className, fatherName, phone]) => {
      const classId = classMap.get(className.toLowerCase());
      if (!classId) return null;
      const rollNumber = (rollByClass.get(classId) ?? 0) + 1;
      rollByClass.set(classId, rollNumber);
      codeSeq += 1;
      const username = pickUniqueStudentUsername(fullName, admissionNumber, takenLower);
      const initialPassword = buildDefaultStudentPassword(admissionNumber);
      return {
        studentCode: `STD-${String(codeSeq).padStart(3, '0')}`,
        username,
        initialPassword,
        fullName,
        admissionNumber,
        classId,
        rollNumber,
        fatherName,
        phone,
      };
    }).filter((x): x is NonNullable<typeof x> => x !== null);

    // Batch insert users -> students -> enrollments in chunks of 100
    const CHUNK = 100;
    for (let i = 0; i < prepared.length; i += CHUNK) {
      const slice = prepared.slice(i, i + CHUNK);
      const { data: insertedUsers, error: uErr } = await sb
        .from('users')
        .insert(
          slice.map((row) => ({
            username: row.username,
            email: null,
            full_name: row.fullName,
            password_hash: hashStudentPassword(row.initialPassword),
            role_id: studentRoleId,
            is_active: 1,
            must_change_password: 0,
          }))
        )
        .select('id, username');

      if (uErr || !insertedUsers) {
        throw new SupabaseQueryError(uErr?.message || 'Failed to seed student user accounts', uErr?.code);
      }

      const userIdByUsername = new Map(
        insertedUsers.map((u) => [String(u.username).toLowerCase(), Number(u.id)])
      );

      const { data: insertedStudents, error: stErr } = await sb
        .from('students')
        .insert(
          slice.map((row) => ({
            student_code: row.studentCode,
            user_id: userIdByUsername.get(row.username.toLowerCase())!,
            full_name: row.fullName,
            admission_number: row.admissionNumber,
            current_class_id: row.classId,
            current_section_id: null,
            current_roll_number: row.rollNumber,
            guardian_name: row.fatherName,
            guardian_phone: row.phone,
            admission_date: '2026-04-01',
            status: 'ACTIVE',
          }))
        )
        .select('id, admission_number, current_class_id, current_roll_number');

      if (stErr || !insertedStudents) {
        throw new SupabaseQueryError(stErr?.message || 'Failed to seed student records', stErr?.code);
      }

      const { error: enrErr } = await sb.from('student_enrollments').insert(
        insertedStudents.map((st) => ({
          student_id: Number(st.id),
          academic_session_id: currentSessionId,
          class_id: Number(st.current_class_id),
          section_id: null,
          roll_number: Number(st.current_roll_number),
          status: 'ENROLLED',
        }))
      );

      if (enrErr) {
        throw new SupabaseQueryError(enrErr.message, enrErr.code);
      }
    }
  } else {
    // Ensure any pre-existing unactivated students receive first-name usernames + kgn<admNo> passwords
    await migrateExistingStudentCredentials(sb);
  }

  const nowIso = new Date().toISOString();
  await sb.from('school_settings').upsert(
    [
      {
        key: 'students_roster_seeded_v2',
        value: '1',
        updated_at: nowIso,
      },
      {
        key: 'students_credentials_v3',
        value: '1',
        updated_at: nowIso,
      },
      {
        key: 'students_credentials_v4',
        value: '1',
        updated_at: nowIso,
      },
      {
        key: 'students_credentials_v5',
        value: '1',
        updated_at: nowIso,
      },
      {
        key: 'students_credentials_v6',
        value: '1',
        updated_at: nowIso,
      },
    ],
    { onConflict: 'key' }
  );

  seedCompleted = true;
}

async function migrateExistingStudentCredentials(
  sb: ReturnType<typeof getSupabase>
): Promise<void> {
  const { data: studentRole } = await sb
    .from('roles')
    .select('id')
    .eq('code', 'STUDENT')
    .maybeSingle();

  const studentRoleId = studentRole ? Number(studentRole.id) : null;
  if (!studentRoleId) return;

  const [allUsers, allStudents] = await Promise.all([
    fetchAllRows<{
      id: number;
      username: string;
      password_hash: string;
      role_id: number;
    }>((from, to) =>
      sb.from('users').select('id, username, password_hash, role_id').range(from, to)
    ),
    fetchAllRows<{
      id: number;
      user_id: number;
      full_name: string;
      admission_number: string;
    }>((from, to) =>
      sb
        .from('students')
        .select('id, user_id, full_name, admission_number')
        .order('id', { ascending: true })
        .range(from, to)
    ),
  ]);

  const userById = new Map(allUsers.map((u) => [Number(u.id), u]));
  const pendingUserIds = new Set<number>();
  for (const u of allUsers) {
    if (
      Number(u.role_id) === studentRoleId &&
      String(u.password_hash || '') === 'PENDING_SETUP'
    ) {
      pendingUserIds.add(Number(u.id));
    }
  }

  if (pendingUserIds.size > 0) {
    const takenLower = new Set<string>();
    for (const u of allUsers) {
      if (!pendingUserIds.has(Number(u.id))) {
        const clean = String(u.username || '').trim().toLowerCase();
        if (clean) takenLower.add(clean);
      }
    }

    const nowIso = new Date().toISOString();
    const updates: Array<{ userId: number; username: string; passwordHash: string }> = [];

    for (const st of allStudents) {
      const uid = Number(st.user_id);
      if (!pendingUserIds.has(uid)) continue;
      const u = userById.get(uid);
      if (!u) continue;

      const nextUsername = pickUniqueStudentUsername(
        String(st.full_name || ''),
        String(st.admission_number || ''),
        takenLower
      );
      const defaultPass = buildDefaultStudentPassword(String(st.admission_number || '')) || 'kgn123';
      updates.push({
        userId: uid,
        username: nextUsername,
        passwordHash: hashStudentPassword(defaultPass),
      });
    }

    const BATCH = 20;
    for (let i = 0; i < updates.length; i += BATCH) {
      const chunk = updates.slice(i, i + BATCH);
      const results = await Promise.all(
        chunk.map((item) =>
          sb
            .from('users')
            .update({
              username: item.username,
              password_hash: item.passwordHash,
              is_active: 1,
              must_change_password: 0,
              updated_at: nowIso,
            })
            .eq('id', item.userId)
        )
      );
      for (const r of results) {
        if (r.error) {
          throw new SupabaseQueryError(r.error.message, r.error.code);
        }
      }
    }
  }

  await sb.from('school_settings').upsert(
    {
      key: 'students_credentials_v3',
      value: '1',
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'key' }
  );
}

async function migrateDuplicateNameOnlyUsernamesV4(
  sb: ReturnType<typeof getSupabase>
): Promise<void> {
  const { data: studentRole } = await sb
    .from('roles')
    .select('id')
    .eq('code', 'STUDENT')
    .maybeSingle();

  const studentRoleId = studentRole ? Number(studentRole.id) : null;
  if (!studentRoleId) return;

  const [allUsers, allStudents] = await Promise.all([
    fetchAllRows<{
      id: number;
      username: string;
      role_id: number;
      last_login_at: string | null;
    }>((from, to) =>
      sb.from('users').select('id, username, role_id, last_login_at').range(from, to)
    ),
    fetchAllRows<{
      id: number;
      user_id: number;
      full_name: string;
      admission_number: string;
    }>((from, to) =>
      sb
        .from('students')
        .select('id, user_id, full_name, admission_number')
        .order('id', { ascending: true })
        .range(from, to)
    ),
  ]);

  const userById = new Map(allUsers.map((u) => [Number(u.id), u]));
  const takenLower = new Set(
    allUsers.map((u) => String(u.username || '').trim().toLowerCase()).filter(Boolean)
  );

  const updates: Array<{ userId: number; username: string }> = [];
  const nowIso = new Date().toISOString();

  for (const st of allStudents) {
    const uid = Number(st.user_id);
    const u = userById.get(uid);
    if (!u || Number(u.role_id) !== studentRoleId) continue;

    const currentUsername = String(u.username || '');
    // Only upgrade accounts that got a digit/number fallback when a name-only option exists
    if (!/[0-9]/.test(currentUsername)) continue;

    takenLower.delete(currentUsername.toLowerCase());
    const nextUsername = pickUniqueStudentUsername(
      String(st.full_name || ''),
      String(st.admission_number || ''),
      takenLower
    );

    if (nextUsername !== currentUsername && !/[0-9]/.test(nextUsername)) {
      updates.push({ userId: uid, username: nextUsername });
    } else {
      takenLower.delete(nextUsername.toLowerCase());
      takenLower.add(currentUsername.toLowerCase());
    }
  }

  const BATCH = 20;
  for (let i = 0; i < updates.length; i += BATCH) {
    const chunk = updates.slice(i, i + BATCH);
    const results = await Promise.all(
      chunk.map((item) =>
        sb
          .from('users')
          .update({ username: item.username, updated_at: nowIso })
          .eq('id', item.userId)
      )
    );
    for (const r of results) {
      if (r.error) {
        throw new SupabaseQueryError(r.error.message, r.error.code);
      }
    }
  }

  await sb.from('school_settings').upsert(
    {
      key: 'students_credentials_v4',
      value: '1',
      updated_at: nowIso,
    },
    { onConflict: 'key' }
  );
}

async function migrateStudentUsernamesLowerV5(
  sb: ReturnType<typeof getSupabase>
): Promise<void> {
  const { data: studentRole } = await sb
    .from('roles')
    .select('id')
    .eq('code', 'STUDENT')
    .maybeSingle();

  const studentRoleId = studentRole ? Number(studentRole.id) : null;
  if (!studentRoleId) return;

  const studentUsers = await fetchAllRows<{
    id: number;
    username: string;
  }>((from, to) =>
    sb.from('users').select('id, username').eq('role_id', studentRoleId).range(from, to)
  );

  const nowIso = new Date().toISOString();
  const toLowerUpdate = studentUsers.filter((u) => {
    const raw = String(u.username || '');
    return raw !== raw.toLowerCase();
  });

  const BATCH = 20;
  for (let i = 0; i < toLowerUpdate.length; i += BATCH) {
    const chunk = toLowerUpdate.slice(i, i + BATCH);
    const results = await Promise.all(
      chunk.map((item) =>
        sb
          .from('users')
          .update({
            username: String(item.username).toLowerCase(),
            updated_at: nowIso,
          })
          .eq('id', item.id)
      )
    );
    for (const r of results) {
      if (r.error) {
        throw new SupabaseQueryError(r.error.message, r.error.code);
      }
    }
  }

  await sb.from('school_settings').upsert(
    {
      key: 'students_credentials_v5',
      value: '1',
      updated_at: nowIso,
    },
    { onConflict: 'key' }
  );
}

async function ensureAllPreUploadedStudentsV6(
  sb: ReturnType<typeof getSupabase>
): Promise<void> {
  const { data: studentRole } = await sb
    .from('roles')
    .select('id')
    .eq('code', 'STUDENT')
    .maybeSingle();

  const studentRoleId = studentRole ? Number(studentRole.id) : null;
  if (!studentRoleId) return;

  const [allUsers, allStudents] = await Promise.all([
    fetchAllRows<{
      id: number;
      username: string;
      password_hash: string;
      role_id: number;
      last_login_at: string | null;
    }>((from, to) =>
      sb.from('users').select('id, username, password_hash, role_id, last_login_at').range(from, to)
    ),
    fetchAllRows<{
      id: number;
      user_id: number | null;
      full_name: string;
      admission_number: string;
    }>((from, to) =>
      sb
        .from('students')
        .select('id, user_id, full_name, admission_number')
        .order('id', { ascending: true })
        .range(from, to)
    ),
  ]);

  const userById = new Map(allUsers.map((u) => [Number(u.id), u]));
  const takenLower = new Set(
    allUsers.map((u) => String(u.username || '').trim().toLowerCase()).filter(Boolean)
  );
  const nowIso = new Date().toISOString();

  for (const st of allStudents) {
    const adm = String(st.admission_number || '').trim();
    const defaultPass = (buildDefaultStudentPassword(adm) || 'kgn123').toLowerCase();
    const uid = st.user_id ? Number(st.user_id) : null;
    const u = uid ? userById.get(uid) : undefined;

    if (!u) {
      const nextUsername = pickUniqueStudentUsername(
        String(st.full_name || ''),
        adm,
        takenLower
      ).toLowerCase();
      const { data: insertedUser, error: insErr } = await sb
        .from('users')
        .insert({
          username: nextUsername,
          email: null,
          full_name: String(st.full_name || '').trim() || 'Student',
          password_hash: hashStudentPassword(defaultPass),
          role_id: studentRoleId,
          is_active: 1,
          must_change_password: 0,
        })
        .select('id')
        .single();
      if (insErr) throw new SupabaseQueryError(insErr.message, insErr.code);

      const { error: linkErr } = await sb
        .from('students')
        .update({ user_id: Number(insertedUser.id), updated_at: nowIso })
        .eq('id', st.id);
      if (linkErr) throw new SupabaseQueryError(linkErr.message, linkErr.code);
      continue;
    }

    if (Number(u.role_id) !== studentRoleId) continue;

    const currentUser = String(u.username || '');
    const lowerUser = currentUser.toLowerCase();
    const hasPendingPass = !String(u.password_hash || '').startsWith('scrypt:');
    const patch: Record<string, unknown> = {};

    if (currentUser !== lowerUser) {
      patch.username = lowerUser;
    }
    if (hasPendingPass) {
      patch.password_hash = hashStudentPassword(defaultPass);
      patch.is_active = 1;
      patch.must_change_password = 0;
    }

    if (Object.keys(patch).length > 0) {
      patch.updated_at = nowIso;
      const { error: updErr } = await sb.from('users').update(patch).eq('id', u.id);
      if (updErr) throw new SupabaseQueryError(updErr.message, updErr.code);
    }
  }

  await sb.from('school_settings').upsert(
    {
      key: 'students_credentials_v6',
      value: '1',
      updated_at: nowIso,
    },
    { onConflict: 'key' }
  );
}
